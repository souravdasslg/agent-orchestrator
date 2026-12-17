export type WindowMaterial = "solid" | "subtle" | "glass";

export type WindowsBackgroundMaterial = "none" | "mica" | "acrylic";

export function isWindowMaterial(value: unknown): value is WindowMaterial {
	return value === "solid" || value === "subtle" || value === "glass";
}

export function windowsBackgroundMaterialFor(material: WindowMaterial): WindowsBackgroundMaterial {
	switch (material) {
		case "subtle":
			return "mica";
		case "glass":
			return "acrylic";
		default:
			return "none";
	}
}
