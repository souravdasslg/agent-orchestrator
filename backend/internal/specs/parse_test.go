package specs

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

type contractFile struct {
	Valid   []validFixture   `json:"valid"`
	Invalid []invalidFixture `json:"invalid"`
}

type validFixture struct {
	File     string  `json:"file"`
	Expected SpecDoc `json:"expected"`
}

type invalidFixture struct {
	File string    `json:"file"`
	Code ErrorCode `json:"code"`
}

func TestParseSharedContractFixtures(t *testing.T) {
	rawContract, err := os.ReadFile(filepath.Join("testdata", "contract.json"))
	require.NoError(t, err)

	var contract contractFile
	require.NoError(t, json.Unmarshal(rawContract, &contract))
	require.NotEmpty(t, contract.Valid)
	require.NotEmpty(t, contract.Invalid)

	for _, tc := range contract.Valid {
		t.Run("valid/"+tc.File, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("testdata", tc.File))
			require.NoError(t, err)

			doc, err := Parse(string(raw))
			require.NoError(t, err)
			require.Equal(t, tc.Expected, *doc)

			formatted := Format(doc)
			reparsed, err := Parse(formatted)
			require.NoError(t, err)
			require.Equal(t, *doc, *reparsed)
			require.Equal(t, formatted, Format(reparsed))
		})
	}

	for _, tc := range contract.Invalid {
		t.Run("invalid/"+tc.File, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("testdata", tc.File))
			require.NoError(t, err)

			_, err = Parse(string(raw))
			require.Error(t, err)
			var parseErr *ParseError
			require.True(t, errors.As(err, &parseErr))
			require.Equal(t, tc.Code, parseErr.Code)
		})
	}
}

func TestSpecIDAndPathHelpers(t *testing.T) {
	n, ok := ParseFeatureID("F-12")
	require.True(t, ok)
	require.Equal(t, 12, n)

	_, ok = ParseFeatureID("F-0")
	require.False(t, ok)
	_, ok = ParseFeatureID("F-01")
	require.False(t, ok)
	_, ok = ParseFeatureID("R-1")
	require.False(t, ok)

	rn, ok := ParseRequirementID("R-7")
	require.True(t, ok)
	require.Equal(t, 7, rn)
	_, ok = ParseRequirementID("R-0")
	require.False(t, ok)

	require.Equal(t, "F-13", NextFeatureID(12))
	require.Equal(t, "F-1", NextFeatureID(0))
	require.Equal(t, "R-4", NextRequirementID(3))
	require.Equal(t, "R-1", NextRequirementID(-2))

	require.Equal(t, "csv-export", Slugify("CSV Export!"))
	require.Equal(t, "feature", Slugify("   "))
	require.Equal(t, "specs/features/reports/csv-export.md", FeatureFilePath("reports", "csv-export"))

	area, slug, pathErr := ValidateFeaturePath("specs/features/reports/csv-export.md")
	require.Nil(t, pathErr)
	require.Equal(t, "reports", area)
	require.Equal(t, "csv-export", slug)

	for _, bad := range []string{
		"",
		"/specs/features/reports/csv-export.md",
		"specs/features/../reports/csv-export.md",
		"docs/features/reports/csv-export.md",
		"specs/features/Reports/csv-export.md",
		"specs/features/reports/csv-export.txt",
		"specs/features/reports/nested/csv-export.md",
	} {
		_, _, err := ValidateFeaturePath(bad)
		require.NotNil(t, err, "expected invalid path for %q", bad)
		require.Equal(t, ErrPathInvalid, err.Code)
	}
}
