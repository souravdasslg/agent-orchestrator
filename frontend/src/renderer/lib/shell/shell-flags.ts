// Fork addition (Shell). Feature visibility flags for surfaces hidden in the
// sharp-list shell while keeping their underlying routes and settings intact.

export const SHELL_FLAGS = {
	showAccountAndSignIn: false,
	showConnectMobile: false,
	showCloudSuggestionBanner: false,
} as const;
