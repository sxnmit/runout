// The director's results as files and text: a games list and the standings as
// CSV, and a short summary to paste in a group chat. The rules live in
// @runout/domain/director/results-export (moved there in DMS6) so the web
// director and the phone make the same files; this file only passes them on.

export {
  GAMES_HEADER,
  STANDINGS_HEADER,
  csvCell,
  csvFile,
  exportFileName,
  fargoIdsFrom,
  gameRows,
  standingRows,
  summaryText,
  type Cell,
} from "@runout/domain/director/results-export";
