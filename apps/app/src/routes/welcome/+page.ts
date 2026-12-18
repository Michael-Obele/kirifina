// The landing page is linked by hand (README, releases, social) and both
// /welcome and /welcome/ must render it. 'ignore' keeps whichever URL was
// typed instead of redirecting, which matters on the static GitHub Pages
// build where /welcome/ has no server to normalise it. Every other route
// keeps SvelteKit's default ('never').
export const trailingSlash = 'ignore';
