package specs_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

func TestReservedFeaturesStayFreeUntilTheRunIsKept(t *testing.T) {
	ctx := context.Background()
	_, svc, _ := newSpecProject(t)
	createSpec(t, svc, specs.CreateSpecInput{Area: "core", Title: "Login"})

	got, err := svc.ReserveFeatures(ctx, "proj-spec", []specs.NewFeature{{Title: "Login", Area: "Core"}, {Title: "Search", Area: "find"}, {Title: "Login", Area: "core"}}, nil)
	require.NoError(t, err)
	require.Equal(t, []specs.ReservedFeature{
		{FeatureID: "F-2", Area: "core", RelPath: "specs/features/core/login-2.md"},
		{FeatureID: "F-3", Area: "find", RelPath: "specs/features/find/search.md"},
		{FeatureID: "F-4", Area: "core", RelPath: "specs/features/core/login-3.md"},
	}, got)
	require.Equal(t, "F-5", createSpec(t, svc, specs.CreateSpecInput{Area: "core", Title: "Made meanwhile"}).FeatureID)

	text := func(id string) string { return "---\nid: " + id + "\ntitle: T\nstatus: shipped\n---\n" }
	kept := []specs.RunSpec{{FeatureID: "F-3", RelPath: got[1].RelPath, Content: text("F-3")}, {FeatureID: "F-1", RelPath: "x", Content: text("F-1"), BaseHash: "old"}}
	requireCode(t, svc.SaveRun(ctx, "proj-spec", kept[:1], "s", "wrong"), "SPEC_USER_ONLY")
	requireCode(t, svc.SaveRun(ctx, "proj-spec", kept, "s", secret), "SPEC_STALE")
	list, err := svc.CurrentSpecs(ctx, "proj-spec")
	require.NoError(t, err)
	require.Len(t, list, 2, "nothing is saved when one of them cannot be")
	require.NoError(t, svc.SaveRun(ctx, "proj-spec", kept[:1], "s", secret))
}
