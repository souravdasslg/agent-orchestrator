// Fork addition (Crew). Per-project crew rules (profile), pinned context items,
// and crew memory notes with domain limits and validation.
package domain

import (
	"fmt"
	"net/url"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Limits for crew rules, pinned context, and memory notes.
const (
	MaxCrewProfileInstructions = 20000
	MaxCrewContextItems        = 24
	MaxCrewContextIDLength     = 64
	MaxCrewContextTitleLength  = 80
	MaxCrewContextTargetLength = 500
	MaxCrewContextNoteLength   = 300
	MaxCrewMemoryNotes         = 200
	MaxCrewMemoryTextLength    = 1000
)

// CrewContextKind distinguishes repo-relative files from external http(s) links.
type CrewContextKind string

// Supported pinned context item kinds.
const (
	CrewContextFile CrewContextKind = "file"
	CrewContextLink CrewContextKind = "link"
)

// CrewContextItem is one file or link pinned for every crew job on a project.
type CrewContextItem struct {
	ID       string
	Kind     CrewContextKind
	Title    string
	Target   string
	Note     string
	LinkKind CrewLinkKind
}

// CrewProfile holds a project's crew-wide rules and ordered pinned context.
type CrewProfile struct {
	Instructions string
	Context      []CrewContextItem
	UpdatedAt    time.Time
}

// CrewMemorySource records whether a user or the PM seat wrote a memory note.
type CrewMemorySource string

// Supported memory note authors.
const (
	CrewMemorySourceUser CrewMemorySource = "user"
	CrewMemorySourcePM   CrewMemorySource = "pm"
)

// CrewMemoryNote is one numbered (M-n) note the crew keeps between jobs.
type CrewMemoryNote struct {
	ID             string
	ProjectID      ProjectID
	Number         int
	Text           string
	Source         CrewMemorySource
	SourceRecordID string
	JobID          string
	Pinned         bool
	Archived       bool
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

// Code returns the human-readable note code (e.g. M-12).
func (n CrewMemoryNote) Code() string {
	return fmt.Sprintf("M-%d", n.Number)
}

// NormalizeAndValidateCrewProfile trims, assigns missing item IDs, classifies
// links, and validates all crew profile and context limits.
func NormalizeAndValidateCrewProfile(p CrewProfile) (CrewProfile, error) {
	instructions := strings.TrimSpace(p.Instructions)
	if utf8.RuneCountInString(instructions) > MaxCrewProfileInstructions {
		return CrewProfile{}, invalidCrew("crew rules must be at most %d characters", MaxCrewProfileInstructions)
	}
	if len(p.Context) > MaxCrewContextItems {
		return CrewProfile{}, invalidCrew("pinned context can hold at most %d items", MaxCrewContextItems)
	}

	usedIDs := make(map[string]struct{}, len(p.Context))
	for _, item := range p.Context {
		if id := strings.TrimSpace(item.ID); id != "" {
			usedIDs[id] = struct{}{}
		}
	}

	seenIDs := make(map[string]struct{}, len(p.Context))
	items := make([]CrewContextItem, 0, len(p.Context))
	for i, raw := range p.Context {
		title := strings.TrimSpace(raw.Title)
		if title == "" {
			return CrewProfile{}, invalidCrew("context item %d needs a title", i+1)
		}
		if utf8.RuneCountInString(title) > MaxCrewContextTitleLength {
			return CrewProfile{}, invalidCrew("context item title must be at most %d characters", MaxCrewContextTitleLength)
		}
		target := strings.TrimSpace(raw.Target)
		if target == "" {
			return CrewProfile{}, invalidCrew("context item %q needs a path or URL", title)
		}
		if utf8.RuneCountInString(target) > MaxCrewContextTargetLength {
			return CrewProfile{}, invalidCrew("context item target must be at most %d characters", MaxCrewContextTargetLength)
		}
		note := strings.TrimSpace(raw.Note)
		if utf8.RuneCountInString(note) > MaxCrewContextNoteLength {
			return CrewProfile{}, invalidCrew("context item note must be at most %d characters", MaxCrewContextNoteLength)
		}

		var linkKind CrewLinkKind
		switch raw.Kind {
		case CrewContextFile:
			clean, err := validateCrewContextFileTarget(target)
			if err != nil {
				return CrewProfile{}, err
			}
			target = clean
		case CrewContextLink:
			if err := validateCrewContextLinkTarget(target); err != nil {
				return CrewProfile{}, err
			}
			linkKind = classifyCrewLink(target)
		default:
			return CrewProfile{}, invalidCrew("context item kind %q must be file or link", raw.Kind)
		}

		id := strings.TrimSpace(raw.ID)
		if id == "" {
			id = nextCrewContextID(title, usedIDs)
		}
		if utf8.RuneCountInString(id) > MaxCrewContextIDLength || !crewMemberIDPattern.MatchString(id) {
			return CrewProfile{}, invalidCrew("context item id %q must use lowercase letters, digits, and dashes", id)
		}
		if _, dup := seenIDs[id]; dup {
			return CrewProfile{}, invalidCrew("duplicate context item id %q", id)
		}
		seenIDs[id] = struct{}{}
		usedIDs[id] = struct{}{}

		items = append(items, CrewContextItem{
			ID:       id,
			Kind:     raw.Kind,
			Title:    title,
			Target:   target,
			Note:     note,
			LinkKind: linkKind,
		})
	}

	return CrewProfile{
		Instructions: instructions,
		Context:      items,
		UpdatedAt:    p.UpdatedAt,
	}, nil
}

func validateCrewContextFileTarget(rel string) (string, error) {
	trimmed := strings.TrimSpace(rel)
	if trimmed == "" || filepath.IsAbs(trimmed) || strings.HasPrefix(trimmed, "/") || strings.HasPrefix(trimmed, `\`) {
		return "", invalidCrew("file path %q must be repo-relative and stay inside the project", rel)
	}
	slashed := strings.ReplaceAll(trimmed, `\`, "/")
	if strings.Contains(slashed, ":") {
		// Reject Windows drive-letter paths (e.g. C:/foo) across platforms.
		if len(slashed) >= 2 && slashed[1] == ':' {
			return "", invalidCrew("file path %q must be repo-relative and stay inside the project", rel)
		}
	}
	clean := path.Clean(slashed)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", invalidCrew("file path %q must be repo-relative and stay inside the project", rel)
	}
	for _, seg := range strings.Split(clean, "/") {
		if seg == ".." {
			return "", invalidCrew("file path %q must be repo-relative and stay inside the project", rel)
		}
	}
	return clean, nil
}

func validateCrewContextLinkTarget(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return invalidCrew("link %q must be an http or https URL", raw)
	}
	return nil
}

func nextCrewContextID(title string, used map[string]struct{}) string {
	base := slugifyCrewID(title)
	if base == "" {
		base = "item"
	}
	if _, ok := used[base]; !ok {
		return base
	}
	for n := 2; ; n++ {
		cand := base + "-" + strconv.Itoa(n)
		if _, ok := used[cand]; !ok {
			return cand
		}
	}
}

func slugifyCrewID(s string) string {
	var b strings.Builder
	prevDash := true
	for _, r := range strings.ToLower(s) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			prevDash = false
		case !prevDash:
			b.WriteByte('-')
			prevDash = true
		}
		if b.Len() >= 48 {
			break
		}
	}
	return strings.Trim(b.String(), "-")
}

// ValidateCrewMemoryText trims and validates one crew memory note's text.
func ValidateCrewMemoryText(text string) (string, error) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return "", invalidCrew("memory note text cannot be empty")
	}
	if utf8.RuneCountInString(trimmed) > MaxCrewMemoryTextLength {
		return "", invalidCrew("memory note must be at most %d characters", MaxCrewMemoryTextLength)
	}
	return trimmed, nil
}

// ValidateCrewMemorySource checks that a memory note's source is user or pm.
func ValidateCrewMemorySource(source CrewMemorySource) error {
	switch source {
	case CrewMemorySourceUser, CrewMemorySourcePM:
		return nil
	default:
		return invalidCrew("memory note source %q must be user or pm", source)
	}
}
