import { ApiError } from "./errors.js";
import { planSchema } from "./assistant-provider.js";
const roles = ["ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"];
async function withViewer(db, user, operation) {
  const c = await db.getConnection();
  let started = false;
  try {
    await c.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await c.beginTransaction();
    started = true;
    const [users] = await c.execute(
      "SELECT id, role, assigned_location, is_active FROM users WHERE id = ? FOR SHARE",
      [user.id],
    );
    const actor = users[0];
    if (
      !actor?.is_active ||
      !roles.includes(actor.role) ||
      actor.role !== user.role ||
      (actor.role !== "ADMIN" &&
        actor.assigned_location !== user.assignedLocation)
    )
      throw new ApiError(
        403,
        "ASSISTANT_ACCESS_CHANGED",
        "Your access changed. Refresh your session.",
      );
    let locations;
    if (actor.role === "ADMIN")
      [locations] = await c.execute(
        "SELECT code, name, is_active FROM locations ORDER BY code",
      );
    else {
      [locations] = await c.execute(
        "SELECT code, name, is_active FROM locations WHERE code = ? FOR SHARE",
        [actor.assigned_location],
      );
      if (!locations[0]?.is_active)
        throw new ApiError(
          403,
          "ASSISTANT_LOCATION_FORBIDDEN",
          "An active assigned location is required.",
        );
    }
    const result = await operation(c, { actor, locations });
    await c.commit();
    started = false;
    return result;
  } catch (error) {
    if (started) {
      try {
        await c.rollback();
      } catch {
        c.destroy();
      }
    }
    throw error;
  } finally {
    c.release();
  }
}
export function assistantCatalog(db, user) {
  return withViewer(db, user, async (c, viewer) => {
    const [materials] =
      viewer.actor.role === "ADMIN"
        ? await c.execute("SELECT code, name FROM materials ORDER BY code")
        : await c.execute(
            "SELECT DISTINCT m.code, m.name FROM warehouse_stock s JOIN materials m ON m.code = s.material_code WHERE s.location_code = ? ORDER BY m.code",
            [viewer.actor.assigned_location],
          );
    return { ...viewer, materials };
  });
}
export async function executeStockPlan(db, user, prepared, untrustedPlan) {
  const parsed = planSchema.safeParse(untrustedPlan);
  if (!parsed.success)
    throw new ApiError(
      502,
      "ASSISTANT_PLAN_INVALID",
      "The stock question could not be understood. Try a shorter question.",
    );
  const plan = {
    ...parsed.data,
    status: prepared.expectedStatus ?? parsed.data.status,
  };
  return withViewer(db, user, async (c, viewer) => {
    const { actor, locations } = viewer;
    const location =
      actor.role === "ADMIN" ? prepared.locationCode : actor.assigned_location;
    if (
      actor.role !== "ADMIN" &&
      prepared.locationCode !== actor.assigned_location
    )
      throw new ApiError(
        403,
        "ASSISTANT_LOCATION_FORBIDDEN",
        "Only your assigned location is available.",
      );
    if (location !== "ALL" && !locations.some((l) => l.code === location))
      throw new ApiError(
        403,
        "ASSISTANT_LOCATION_FORBIDDEN",
        "The selected location is unavailable.",
      );
    const clauses = [],
      values = [];
    if (location !== "ALL") {
      clauses.push("s.location_code = ?");
      values.push(location);
    }
    if (prepared.materialCode) {
      clauses.push("s.material_code = ?");
      values.push(prepared.materialCode);
    }
    const predicates = {
      NORMAL: "s.quantity > m.minimum_stock",
      WARNING: "s.quantity = m.minimum_stock",
      LOW: "s.quantity < m.minimum_stock",
    };
    if (plan.status !== "ALL") clauses.push(predicates[plan.status]);
    const from =
      "FROM warehouse_stock s JOIN materials m ON m.code = s.material_code JOIN locations l ON l.code = s.location_code";
    const where = clauses.length ? clauses.join(" AND ") : "1 = 1";
    const [counts] = await c.execute(
      `SELECT COUNT(*) AS total ${from} WHERE ${where}`,
      values,
    );
    let rows, columns;
    if (plan.kind === "SUMMARY") {
      const [records] = await c.execute(
        `SELECT s.location_code, l.name AS location_name, COUNT(*) AS total,
        COALESCE(SUM(s.quantity > m.minimum_stock),0) AS normal,
        COALESCE(SUM(s.quantity = m.minimum_stock),0) AS warning,
        COALESCE(SUM(s.quantity < m.minimum_stock),0) AS low
        ${from} WHERE ${where} GROUP BY s.location_code,l.name ORDER BY s.location_code LIMIT 51`,
        values,
      );
      rows = records.slice(0, 50).map((r) => ({
        location: r.location_code,
        locationName: r.location_name,
        total: Number(r.total),
        normal: Number(r.normal),
        warning: Number(r.warning),
        low: Number(r.low),
      }));
      columns = [
        ["location", "Location Code"],
        ["locationName", "Location"],
        ["total", "Stock Records"],
        ["normal", "Normal"],
        ["warning", "Warning"],
        ["low", "Low Stock"],
      ];
      return {
        kind: plan.kind,
        status: plan.status,
        scope: location,
        columns,
        rows,
        total: Number(counts[0].total),
        hasMore: records.length > 50,
        asOf: new Date().toISOString(),
      };
    }
    const [records] = await c.execute(
      `SELECT s.location_code,l.name AS location_name,s.material_code,m.name AS material_name,m.unit,s.quantity,m.minimum_stock,
      CASE WHEN s.quantity < m.minimum_stock THEN 'LOW' WHEN s.quantity = m.minimum_stock THEN 'WARNING' ELSE 'NORMAL' END AS stock_status
      ${from} WHERE ${where} ORDER BY s.location_code,m.name,s.material_code LIMIT 51`,
      values,
    );
    rows = records.slice(0, 50).map((r) => ({
      location: r.location_code,
      locationName: r.location_name,
      materialCode: r.material_code,
      materialName: r.material_name,
      quantity: Number(r.quantity),
      unit: r.unit,
      minimum: Number(r.minimum_stock),
      status: r.stock_status,
    }));
    columns = [
      ["location", "Location Code"],
      ["locationName", "Location"],
      ["materialCode", "Material Code"],
      ["materialName", "Material"],
      ["quantity", "Quantity"],
      ["unit", "Unit"],
      ["minimum", "Minimum"],
      ["status", "Status"],
    ];
    return {
      kind: plan.kind,
      status: plan.status,
      scope: location,
      columns,
      rows,
      total: Number(counts[0].total),
      hasMore: records.length > 50,
      asOf: new Date().toISOString(),
    };
  });
}
export function stockReply(result, language) {
  if (!result.total)
    return {
      ENGLISH: "No current stock records matched this question.",
      SINGLISH: "Me prashnayata galapena current stock records hambune na.",
      SINHALA: "මෙම ප්‍රශ්නයට ගැළපෙන වත්මන් තොග වාර්තා හමු වුණේ නැහැ.",
    }[language];
  if (result.kind === "SUMMARY")
    return {
      ENGLISH:
        "Here is the current stock-record summary. Counts refer to material/location records; quantities in different units are not added together.",
      SINGLISH:
        "Menna danata thiyena stock records wala summary eka. Me ganan material/location records ganan; wenas units wala quantities ekathu karala na.",
      SINHALA:
        "මෙන්න වත්මන් තොග වාර්තාවල සාරාංශය. මෙහි දැක්වෙන්නේ ද්‍රව්‍ය/ගබඩා වාර්තා ගණනයි; වෙනස් ඒකකවල ප්‍රමාණ එකතු කර නැහැ.",
    }[language];
  return {
    ENGLISH: "Here are the current stock details from the database.",
    SINGLISH: "Menna database eke danata thiyena stock details.",
    SINHALA: "මෙන්න දත්ත ගබඩාවේ දැනට තිබෙන තොග විස්තර.",
  }[language];
}