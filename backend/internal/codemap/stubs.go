// Fork addition (Map): placeholder methods for Changes, Trace, and CrewOverlay
// (implemented in full in subsequent slices).
package codemap

import (
	"context"
)

// Changes returns branch diff and blast radius (implemented in changes.go).
func (s *Service) Changes(ctx context.Context, projectID, checkout, base string) (ChangesResponse, error) {
	return s.computeChanges(ctx, projectID, checkout, base)
}

// Trace returns an end-to-end lane-ordered trace (implemented in trace.go).
func (s *Service) Trace(ctx context.Context, projectID, checkout, from, to string) (TraceResponse, error) {
	return s.computeTrace(ctx, projectID, checkout, from, to)
}

// CrewOverlay returns crew job marks and pen timeline (implemented in crew.go).
func (s *Service) CrewOverlay(ctx context.Context, projectID, checkout, jobID string) (CrewOverlayResponse, error) {
	return s.computeCrewOverlay(ctx, projectID, checkout, jobID)
}

func (s *Service) computeChanges(ctx context.Context, projectID, checkout, base string) (ChangesResponse, error) {
	_, _, err := s.resolveEntry(ctx, projectID, checkout, true)
	if err != nil {
		return ChangesResponse{}, err
	}
	return ChangesResponse{Base: base, ChangedGroups: []ChangesGroup{}, BlastRadiusGroups: []string{}, BlastRadiusPkgs: []string{}, ChangedPackages: []string{}, Files: []ChangesFile{}, TestCommands: []string{}}, nil
}

func (s *Service) computeTrace(ctx context.Context, projectID, checkout, from, to string) (TraceResponse, error) {
	_, _, err := s.resolveEntry(ctx, projectID, checkout, true)
	if err != nil {
		return TraceResponse{}, err
	}
	return TraceResponse{From: from, To: to, Languages: []string{}, Hops: []TraceHop{}}, nil
}

func (s *Service) computeCrewOverlay(ctx context.Context, projectID, checkout, jobID string) (CrewOverlayResponse, error) {
	_, _, err := s.resolveEntry(ctx, projectID, checkout, true)
	if err != nil {
		return CrewOverlayResponse{}, err
	}
	return CrewOverlayResponse{JobID: jobID, Members: []CrewMemberMark{}, Timeline: []CrewPenSegment{}}, nil
}
