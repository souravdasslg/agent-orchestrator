package typescript

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTSResolverAndExtractor(t *testing.T) {
	dir := t.TempDir()
	mustWrite := func(rel, body string) {
		t.Helper()
		full := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	mustWrite("package.json", `{"name":"root","workspaces":["packages/*"]}`)
	mustWrite("packages/ui-kit/package.json", `{"name":"@demo/ui-kit","source":"src/index.ts"}`)
	mustWrite("packages/ui-kit/src/index.ts", `export function Button() { return null; }`)
	mustWrite("frontend/tsconfig.json", `{
		// JSONC comment
		"compilerOptions": {
			"baseUrl": ".",
			"paths": {
				"@/*": ["./src/renderer/*"],
			}
		}
	}`)
	mustWrite("frontend/src/renderer/hooks/useCrew.ts", `export function useApproveCrewPlan() { return { mutate: (id: string) => id }; }`)
	mustWrite("frontend/src/renderer/lib/client.ts", `export const apiClient = { POST: (p: string) => p };`)

	cardSrc := []byte(`import { memo } from "react";
import { Button } from "@demo/ui-kit";
import { useApproveCrewPlan } from "@/hooks/useCrew";
import { apiClient } from "../lib/client";
import * as Sentry from "@sentry/electron";

export const PlanCard = memo(function PlanCard() {
	const approve = useApproveCrewPlan();
	apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/approve");
	Sentry.captureMessage("ok");
	return Button();
});
`)
	mustWrite("frontend/src/renderer/components/PlanCard.tsx", string(cardSrc))

	files := []string{
		"packages/ui-kit/src/index.ts",
		"frontend/src/renderer/hooks/useCrew.ts",
		"frontend/src/renderer/lib/client.ts",
		"frontend/src/renderer/components/PlanCard.tsx",
	}
	res := NewResolver(dir, files)

	extracted, err := ExtractFile("tsx", "frontend/src/renderer/components/PlanCard.tsx", cardSrc, res)
	if err != nil {
		t.Fatalf("ExtractFile: %v", err)
	}

	var sawAlias, sawRelative, sawWorkspace, sawExternal bool
	for _, imp := range extracted.Imports {
		switch imp.RawPath {
		case "@/hooks/useCrew":
			if !imp.External && imp.Resolved == "frontend/src/renderer/hooks/useCrew.ts" {
				sawAlias = true
			}
		case "../lib/client":
			if !imp.External && imp.Resolved == "frontend/src/renderer/lib/client.ts" {
				sawRelative = true
			}
		case "@demo/ui-kit":
			if !imp.External && imp.Resolved == "packages/ui-kit/src/index.ts" {
				sawWorkspace = true
			}
		case "@sentry/electron":
			if imp.External {
				sawExternal = true
			}
		}
	}
	if !sawAlias || !sawRelative || !sawWorkspace || !sawExternal {
		t.Fatalf("imports mismatch: alias=%v rel=%v ws=%v ext=%v imports=%+v", sawAlias, sawRelative, sawWorkspace, sawExternal, extracted.Imports)
	}

	var sawHookCall, sawAPICall bool
	for _, c := range extracted.Calls {
		if c.CalleeName == "useApproveCrewPlan" && c.TargetPkg == "frontend/src/renderer/hooks/useCrew.ts" && c.Precision == "resolved" {
			sawHookCall = true
		}
		if c.Qualifier == "apiClient" && c.CalleeName == "POST" && c.FirstArg == "/api/v1/projects/{id}/crew/jobs/{jobId}/approve" {
			sawAPICall = true
		}
	}
	if !sawHookCall || !sawAPICall {
		t.Fatalf("missing expected calls: hook=%v api=%v calls=%+v", sawHookCall, sawAPICall, extracted.Calls)
	}
}
