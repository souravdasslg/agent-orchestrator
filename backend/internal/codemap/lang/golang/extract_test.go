package golang

import (
	"testing"
)

func TestExtractFileImportsSymbolsAndCallPrecision(t *testing.T) {
	src := []byte(`package crew

import (
	"context"

	"github.com/example/app/internal/domain"
	"github.com/example/app/internal/httpd/apierr"
	storepkg "github.com/example/app/internal/storage/store"
)

type Service struct {
	store *storepkg.Store
}

func (s *Service) ApprovePlan(ctx context.Context, id string) (domain.Job, error) {
	if id == "" {
		return domain.Job{}, apierr.Forbidden("NO", "denied")
	}
	job := s.getJob(id)
	_ = s.store.ApproveCrewJob(ctx, id)
	return job, nil
}

func (s *Service) getJob(id string) domain.Job {
	return domain.Job{}
}
`)

	got, err := ExtractFile("backend", "github.com/example/app", "backend/internal/service/crew/jobs.go", src)
	if err != nil {
		t.Fatalf("ExtractFile: %v", err)
	}
	if got.Package != "internal/service/crew" {
		t.Fatalf("Package = %q, want internal/service/crew", got.Package)
	}
	if len(got.Imports) != 4 {
		t.Fatalf("expected 4 imports, got %d: %+v", len(got.Imports), got.Imports)
	}

	var sawAPIERR, sawStore bool
	for _, imp := range got.Imports {
		if imp.Resolved == "internal/httpd/apierr" && !imp.External {
			sawAPIERR = true
		}
		if imp.Resolved == "internal/storage/store" && imp.Alias == "storepkg" && !imp.External {
			sawStore = true
		}
	}
	if !sawAPIERR || !sawStore {
		t.Fatalf("expected internal imports apierr and storepkg, got %+v", got.Imports)
	}

	var sawApproveSym bool
	for _, sym := range got.Symbols {
		if sym.Name == "Service.ApprovePlan" && sym.Kind == "method" && sym.Exported && sym.LineStart == 15 {
			sawApproveSym = true
		}
	}
	if !sawApproveSym {
		t.Fatalf("expected Service.ApprovePlan at line 15, got %+v", got.Symbols)
	}

	var sawResolvedAPIERR, sawResolvedSelf, sawSyntacticStore bool
	for _, c := range got.Calls {
		if c.CallerSymbol != "Service.ApprovePlan" {
			continue
		}
		if c.CalleeName == "Forbidden" && c.TargetPkg == "internal/httpd/apierr" && c.Precision == "resolved" && c.FirstArg == "NO" {
			sawResolvedAPIERR = true
		}
		if c.CalleeName == "Service.getJob" && c.TargetPkg == "internal/service/crew" && c.Precision == "resolved" {
			sawResolvedSelf = true
		}
		if c.CalleeName == "ApproveCrewJob" && c.TargetPkg == "internal/storage/store" && c.Precision == "syntactic" {
			sawSyntacticStore = true
		}
	}
	if !sawResolvedAPIERR || !sawResolvedSelf || !sawSyntacticStore {
		t.Fatalf("missing expected calls: apierr=%v self=%v store=%v calls=%+v", sawResolvedAPIERR, sawResolvedSelf, sawSyntacticStore, got.Calls)
	}
}
