// Fork addition (Specs): semantic frontend types matching generated schema.ts.
import type { components } from "../../../api/schema";

export type SpecTree = components["schemas"]["SpecTree"];
export type SpecTreeEntry = components["schemas"]["SpecTreeEntry"];
export type SpecFileDetail = components["schemas"]["SpecFileDetail"];
export type SpecVersionEntry = components["schemas"]["SpecVersionEntry"];
export type SpecVersionContent = components["schemas"]["SpecVersionContent"];
export type SpecDiffResult = components["schemas"]["SpecDiffResult"];
export type SpecProposal = components["schemas"]["SpecProposal"];
export type SpecExportResponse = components["schemas"]["SpecExportResponse"];
export type SpecWriteResult = components["schemas"]["SpecWriteResult"];
export type SpecRequirementState = components["schemas"]["SpecRequirementState"];
export type CreateSpecRequest = components["schemas"]["CreateSpecRequest"];
export type UpdateSpecRequest = components["schemas"]["UpdateSpecRequest"];
export type SpecDoc = components["schemas"]["SpecDoc"];
export type SpecParseResponse = components["schemas"]["SpecParseResponse"];
export type SpecStatus = "idea" | "planned" | "building" | "shipped" | "changed" | "retired";
