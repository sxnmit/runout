// The "$N pot" in the header above every round, Players and Payouts tab, and on
// public screens. The rule lives once in @runout/domain/director/pot (moved there
// for the phone's director, DMS5), so the web and the phone show the same pot.

export { directorPot, publicPot } from "@runout/domain/director/pot";
