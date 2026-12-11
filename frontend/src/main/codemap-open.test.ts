// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildLineAwareEditorArgs, openCodemapFileInEditor } from "./codemap-open";

describe("codemap-open", () => {
	it("builds line-aware args for VS Code family, JetBrains, Zed, and file-only fallback", () => {
		expect(buildLineAwareEditorArgs("vscode", "/usr/local/bin/code", "/repo/a.go", 42)).toEqual(["-g", "/repo/a.go:42"]);
		expect(buildLineAwareEditorArgs("cursor", "/usr/local/bin/cursor", "/repo/a.go", 42)).toEqual(["-g", "/repo/a.go:42"]);
		expect(buildLineAwareEditorArgs("goland", "/usr/local/bin/goland", "/repo/a.go", 42)).toEqual(["--line", "42", "/repo/a.go"]);
		expect(buildLineAwareEditorArgs("zed", "/usr/local/bin/zed", "/repo/a.go", 42)).toEqual(["/repo/a.go:42"]);
		expect(buildLineAwareEditorArgs("sublime", "/usr/local/bin/subl", "/repo/a.go", 42, (fp) => [fp])).toEqual(["/repo/a.go"]);
	});

	it("opens a file at line in the preferred editor and blocks path traversal outside checkout", async () => {
		const launch = vi.fn().mockResolvedValue(undefined);
		const deps = {
			platform: "darwin" as const,
			env: { PATH: "/usr/local/bin" },
			homeDir: "/Users/test",
			readPreference: async () => "vscode" as const,
			launch,
			realPath: async (p: string) => p.replace("/repo/../etc/passwd", "/etc/passwd"),
			isExecutable: (p: string) => p === "/usr/local/bin/code",
			isDirectory: (p: string) => p === "/repo",
		};

		const opened = await openCodemapFileInEditor(deps, {
			checkoutPath: "/repo",
			filePath: "backend/jobs.go",
			line: 403,
		});
		expect(opened.editorId).toBe("vscode");
		expect(launch).toHaveBeenCalledWith("/usr/local/bin/code", ["-g", "/repo/backend/jobs.go:403"], "/repo/backend");

		await expect(
			openCodemapFileInEditor(deps, {
				checkoutPath: "/repo",
				filePath: "../etc/passwd",
				line: 1,
			}),
		).rejects.toThrow("outside the project checkout");
	});

	it("handles Windows drive-letter case differences inside the checkout and still blocks escapes", async () => {
		const launch = vi.fn().mockResolvedValue(undefined);
		const deps = {
			platform: "win32" as const,
			env: { PATH: "C:\\Program Files\\VSCode\\bin" },
			homeDir: "C:\\Users\\test",
			readPreference: async () => "vscode" as const,
			launch,
			realPath: async (p: string) => {
				if (p.toLowerCase() === "c:\\work\\repo") return "C:\\Work\\Repo";
				if (p.toLowerCase().includes("escape")) return "c:\\work\\other\\secret.txt";
				return "c:\\work\\repo\\src\\app.ts";
			},
			isExecutable: (p: string) => p.toLowerCase().endsWith("code.cmd") || p.toLowerCase().endsWith("code.exe"),
			isDirectory: (p: string) => p.toLowerCase() === "c:\\work\\repo",
		};
		const opened = await openCodemapFileInEditor(deps, {
			checkoutPath: "c:\\work\\repo",
			filePath: "src\\app.ts",
			line: 12,
		});
		expect(opened.editorId).toBe("vscode");
		await expect(
			openCodemapFileInEditor(deps, {
				checkoutPath: "c:\\work\\repo",
				filePath: "..\\escape\\secret.txt",
				line: 1,
			}),
		).rejects.toThrow("outside the project checkout");
	});
});
