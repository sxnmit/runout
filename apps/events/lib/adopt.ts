// What happens to a device's undo steps when it takes a newer copy of the event from the
// database. The rule lives once in @runout/domain/director/adopt, shared with the phone app.
export { adopt, sameState, withCurrentReceipts } from "@runout/domain/director/adopt";
