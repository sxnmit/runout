// How a refusal from a director's sign-up route reads in this app. The rule lives once in
// @runout/domain/director/refusal, shared with the phone app; signup-api.ts uses it for the
// list, the settings and a status change.
export { NOT_DIRECTOR, refusal } from "@runout/domain/director/refusal";
