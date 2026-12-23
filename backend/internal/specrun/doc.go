// Package specrun lets agents write a project's feature specs from its code while the user watches
// (Fork addition (Specs)).
//
// A run starts one read-only agent that lists the features. The daemon reserves their ids, starts up to two
// more agents in the same checkout and hands the features out one by one. What the agents read and write
// becomes an ordered log of events, which the app replays and follows live. Nothing is saved until the user
// keeps it.
package specrun
