// Fork addition (Map): placeholder methods for Changes, Trace, and CrewOverlay
// (implemented in full in subsequent slices).
package codemap

import (
	"context"
)

// CrewOverlay returns crew job marks and pen timeline (implemented in crew.go).
func (s *Service) CrewOverlay(ctx context.Context, projectID, checkout, jobID string) (CrewOverlayResponse, error) {
	return s.computeCrewOverlay(ctx, projectID, checkout, jobID)
}

func (s *Service) computeCrewOverlay(ctx context.Context, projectID, checkout, jobID string) (CrewOverlayResponse, error) {
	_, _, err := s.resolveEntry(ctx, projectID, checkout, true)
	if err != nil {
		return CrewOverlayResponse{}, err
	}
	return CrewOverlayResponse{JobID: jobID, Members: []CrewMemberMark{}, Timeline: []CrewPenSegment{}}, nil
}
