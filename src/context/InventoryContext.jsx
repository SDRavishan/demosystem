import { createContext, useContext, useState } from "react";

const InventoryContext = createContext();

export function InventoryProvider({ children }) {
  // CATEGORY DATA
  const [categories, setCategories] = useState([
    {
      code: "C001",
      name: "Fabric",
      defaultUnit: "m",
      description: "Garment fabric materials (cotton, polyester, etc.)",
    },
    {
      code: "C002",
      name: "Thread",
      defaultUnit: "rolls",
      description: "Sewing thread materials",
    },
    {
      code: "C003",
      name: "Button",
      defaultUnit: "pcs",
      description: "Garment buttons and fasteners",
    },
    {
      code: "C004",
      name: "Zipper",
      defaultUnit: "pcs",
      description: "Zipper materials",
    },
    {
      code: "C005",
      name: "Interlining",
      defaultUnit: "m",
      description: "Interlining and fusible materials",
    },
    {
      code: "C006",
      name: "Velcro",
      defaultUnit: "m",
      description: "Velcro and hook & loop materials",
    },
    {
      code: "C007",
      name: "Labels",
      defaultUnit: "pcs",
      description: "Labels, tags and branding materials",
    },
    {
      code: "C008",
      name: "Elastic",
      defaultUnit: "m",
      description: "Elastic materials",
    },
  ]);

  // MATERIAL DATA
  const [materials, setMaterials] = useState([
    {
      code: "M001",
      name: "Cotton Fabric",
      category: "Fabric",
      unit: "m",
      minimumStock: 150,
    },
    {
      code: "M002",
      name: "Black Thread",
      category: "Thread",
      unit: "rolls",
      minimumStock: 50,
    },
    {
      code: "M003",
      name: "Button Type A",
      category: "Button",
      unit: "pcs",
      minimumStock: 300,
    },
    {
      code: "M004",
      name: "Zipper Black",
      category: "Zipper",
      unit: "pcs",
      minimumStock: 150,
    },
    {
      code: "M005",
      name: "Button Type B",
      category: "Button",
      unit: "pcs",
      minimumStock: 300,
    },
    {
      code: "M006",
      name: "White Thread",
      category: "Thread",
      unit: "rolls",
      minimumStock: 50,
    },
    {
      code: "M007",
      name: "White Fabric",
      category: "Fabric",
      unit: "m",
      minimumStock: 150,
    },
    {
      code: "M008",
      name: "Elastic",
      category: "Elastic",
      unit: "m",
      minimumStock: 100,
    },
  ]);
  //location data
const [locations, setLocations] = useState([
  {
    code: "LOC-001",
    name: "Polgahawela",
    contactNumber: "0376737585",
  },
  {
    code: "LOC-002",
    name: "Weeraketiya",
    contactNumber: "0477587435",
  },
  {
    code: "LOC-003",
    name: "Wattala",
    contactNumber: "0336589495",
  },
  {
    code: "LOC-004",
    name: "Hasalaka",
    contactNumber: "0554467689",
  },
]);

  return (
    <InventoryContext.Provider
      value={{
        categories,
        setCategories,
        materials,
        setMaterials,
        locations,
        setLocations,
      }}
    >
      {children}
    </InventoryContext.Provider>
  );
}

export function useInventory() {
  return useContext(InventoryContext);
}