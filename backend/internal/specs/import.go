// Fork addition (Specs): one-time import of a project's spec files into the local database.
package specs

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

const featuresDir = "specs/features"

// ImportSpecFile is one spec file as it was read, with its path below the project folder.
type ImportSpecFile struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

// ImportSpecsInput holds the files to import. Without files, the project folder is read.
type ImportSpecsInput struct {
	Files []ImportSpecFile `json:"files,omitempty"`
}

// ImportSpecsResult defines the ImportSpecsResult type.
type ImportSpecsResult struct {
	ProjectID     string `json:"projectId"`
	ImportedCount int    `json:"importedCount"`
}

func isFeaturePath(name string) bool {
	_, _, err := ValidateFeaturePath(name)
	return err == nil
}

// walkSpecFiles visits every spec file below root without following links out of it.
func walkSpecFiles(root string, visit func(dir *os.Root, name string) error) error {
	dir, err := os.OpenRoot(root)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer func() { _ = dir.Close() }()
	err = fs.WalkDir(dir.FS(), featuresDir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.Type().IsRegular() || !isFeaturePath(name) {
			return nil
		}
		return visit(dir, name)
	})
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

// ReadSpecFiles reads every spec file below root.
func ReadSpecFiles(root string) ([]ImportSpecFile, error) {
	files := []ImportSpecFile{}
	err := walkSpecFiles(root, func(dir *os.Root, name string) error {
		content, err := dir.ReadFile(name)
		if err == nil {
			files = append(files, ImportSpecFile{Path: path.Clean(name), Content: string(content)})
		}
		return err
	})
	return files, err
}

// countSpecFiles returns 0 when one of the files cannot be opened, because the import would fail as well.
func countSpecFiles(root string) int {
	count := 0
	err := walkSpecFiles(root, func(dir *os.Root, name string) error {
		file, err := dir.Open(name)
		if err != nil {
			return err
		}
		count++
		return file.Close()
	})
	if err != nil {
		return 0
	}
	return count
}

// ImportSpecs saves spec files as the first version of a project's specs, text and ids unchanged.
// It is refused once the project has specs.
func (s *Service) ImportSpecs(ctx context.Context, projectID string, input ImportSpecsInput) (ImportSpecsResult, error) {
	proj, err := s.requireProject(ctx, projectID)
	if err != nil {
		return ImportSpecsResult{}, err
	}
	files := input.Files
	if len(files) == 0 {
		if files, err = ReadSpecFiles(proj.Path); err != nil {
			return ImportSpecsResult{}, err
		}
	}
	if len(files) == 0 {
		return ImportSpecsResult{}, apierr.Invalid("SPEC_IMPORT_EMPTY", "No spec files found under "+featuresDir, nil)
	}
	err = s.write(ctx, projectID, func(w *specWrite) error {
		if len(w.specs) > 0 {
			return apierr.New(apierr.KindConflict, "SPEC_IMPORT_NOT_EMPTY", "This project already has specs; an import only starts an empty one", nil)
		}
		for _, file := range files {
			doc, err := Parse(file.Content)
			if err == nil {
				_, err = w.insert(file.Path, file.Content, "Imported", "", doc)
			}
			if err != nil {
				return apierr.Invalid("SPEC_IMPORT_INVALID", fmt.Sprintf("Nothing was imported: %s: %v", file.Path, err), nil)
			}
		}
		return nil
	})
	if err != nil {
		return ImportSpecsResult{}, err
	}
	return ImportSpecsResult{ProjectID: projectID, ImportedCount: len(files)}, nil
}
