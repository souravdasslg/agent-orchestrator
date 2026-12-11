// Fork addition (Crew). Which crew engine the app's screens use.
import { describe, expect, it } from "vitest";
import { crewEngineFor, previewCrewClient } from "./crew-client";

describe("the app's crew engine", () => {
	it("is the sample crew in the browser preview, whose projects the daemon doesn't know", () => {
		expect(crewEngineFor({ preview: true, dev: false, asked: null })).toBe("sample");
	});

	it("is the daemon in the desktop app", () => {
		expect(crewEngineFor({ preview: false, dev: true, asked: null })).toBe("daemon");
		expect(crewEngineFor({ preview: false, dev: false, asked: null })).toBe("daemon");
	});

	it("runs the sample crew in a development build when asked, never in a release", () => {
		expect(crewEngineFor({ preview: false, dev: true, asked: "sample" })).toBe("sample");
		expect(crewEngineFor({ preview: false, dev: false, asked: "sample" })).toBe("daemon");
		expect(crewEngineFor({ preview: false, dev: true, asked: "daemon" })).toBe("daemon");
	});

	it("propagates preview crew approval errors instead of fabricating a job", async () => {
		await expect(previewCrewClient.jobs!.approvePlan("missing-job-id")).rejects.toThrow();
	});
});
