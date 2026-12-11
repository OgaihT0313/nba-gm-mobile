// The GM's event feed (SeasonState.events): newest first, and only this many
// kept. One number for every place that adds to it -- the day's simulation
// used to keep 50 and the offseason, staff and lifecycle 60, so the feed
// shrank back to 50 on the first day of every season.
//
// A leaf module (no imports), so the runner and every service can use it
// without an import cycle.

export const EVENT_FEED_LIMIT = 60;
