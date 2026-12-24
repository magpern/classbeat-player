// Checks the server's address before a release is built (issue #1335) and writes the release workflow's
// output `backend_origin`: the address when PUBLISH is true, nothing for every other build. Ends with 1 when
// a release has none or one that is not valid. A dry run only says what a release would do.
// Usage: PUBLISH=true|false PLAYER_BACKEND_ORIGIN=... node packaging/release-address.ts >>"$GITHUB_OUTPUT"
import { ADDRESS_SETTING, releaseAddress } from "./address.ts";

const { PUBLISH: publish, [ADDRESS_SETTING]: setting } = process.env;
const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const WHERE = `Set the repository variable ${ADDRESS_SETTING} (docs/runbooks/player-release.md, section 4c).`;
try {
  const address = releaseAddress(publish, setting);
  if (publish === "false") {
    try {
      console.error(`no release, so the packages carry no address; a release would carry ${releaseAddress("true", setting)}`);
    } catch (e) {
      console.error(`no release, so the packages carry no address; a release would stop here: ${why(e)}. ${WHERE}`);
    }
  }
  process.stdout.write(`backend_origin=${address}\n`);
} catch (e) {
  console.error(`no release: ${why(e)}. ${WHERE}`);
  process.exitCode = 1;
}
