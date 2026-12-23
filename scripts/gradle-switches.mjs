// Finds every line that could change how Gradle checks what it downloads (#1194): a line that runs Gradle, or that
// names one of its settings, environment variables, start scripts or the list of checksums. The caller decides which
// exact lines are fine; anything else is refused, so a new way to write an old thing is refused too.
const RUNS = String.raw`(?<![\w.-])gradlew?(?:\.bat)?(?![\w./-])|gradle-wrapper\.jar|GradleWrapperMain|uses:\s*["']?gradle\/`;
const SETTINGS = String.raw`dependency\W{0,3}verification|verification-metadata|startParameter|systemProp\.|gradle\.properties|init\.d\b|init\.gradle`;
const VARIABLES = String.raw`(?:GRADLE|JAVA|JAVA_TOOL)_OPT|ORG_GRADLE_PROJECT|GRADLE_USER_HOME|(?<!import )org\.gradle\.`;
// "Gradle" with a capital is prose; the settings are read in any case.
const RUN = new RegExp(RUNS);
const NAME = new RegExp(`${SETTINGS}|${VARIABLES}`, "i");
// In a workflow or script: a path in a `gradle` folder or in Gradle's own folder (but for the two that CI caches), a
// build file, a command that removes or replaces files by a pattern or near the Android project, and running a file
// that this check does not read.
const COMMAND = new RegExp(
  [
    String.raw`(?<![\w.-])gradle[/*?\[]`,
    String.raw`(?<![\w*)])\.gradle(?![\w-])(?!\/(?:caches\/modules-2|wrapper\/dists))`,
    String.raw`\b(?:settings|build)\.gradle`,
    String.raw`(?:\b(?:rm|mv|cp|ln|rsync|sed -i|git (?:clean|checkout|restore|rm|apply)|unlink|truncate|patch|tee)\s|\b(?:writeFile|rm|cp|copyFile|rename|unlink|symlink)(?:Sync)?\(|-delete\b).*(?:\bandroid\b|\.xml|\*)`,
    String.raw`(?:\bandroid\b|\.xml|\*).*(?:-delete\b|\bxargs\b)`,
    String.raw`\b(?:bash|sh|source|node|python3?)\s+(?:-\S+\s+)*\S*\.(?:md|swift|kt)\b`,
  ].join("|"),
);
// In a build file: loading another file, build or class, a library that is no download, and reaching a member by a
// name that is put together.
const LOADS =
  /\bapply\b(?!\s+false)|includeBuild|buildSrc|buildscript|classpath|evaluate|GroovyShell|ScriptEngine|ClassLoader|flatDir|[fF]ileTree|\bfiles\s*\(|reflect|forName|get(?:Declared)?Method|invokeMethod|metaClass|setProperty|\\u+[0-9a-f]{4}|\.\s*["'][\w$]/i;

const buildFile = (path) => /\.(gradle|kts|dcl|groovy)$|(^|\/)buildSrc\//.test(path);
const command = (path) =>
  !buildFile(path) && (/\.(ya?ml|sh|bash|[cm]js|json|toml|py|rb|bat|cmd|ps1)$|(^|\/)[^/.]+$|Dockerfile/.test(path) || (/\.[jt]s$/.test(path) && !/\/(src|test)\//.test(path)));

/** Whether Gradle reads the file by its name or place, whatever a build says; only known ones may exist. */
export const readByGradle = (path) =>
  /(^|\/)(buildSrc|init\.d|gradle)\/|(^|\/)gradle[\w.-]*\.(properties|jar)$|\.gradle(\.\w+)?$|\.versions\.toml$|(^|\/)gradlew(\.bat)?$/.test(path) ||
  /^player\/(mobile\/android|spikes\/android-follower)\/(?!(app|core)\/src\/|tools\/)/.test(path);

const yaml = (path) => /\.ya?ml$/.test(path);
const slashes = (path) => /\.(gradle|kts|groovy|[cm]?[jt]s)$/.test(path);
const indent = (line) => line.search(/\S|$/);

/** The lines of a file as they are read: whole-line comments out, a continued line and a folded YAML value on one line. */
export function logicalLines(path, text) {
  // Comments go first: a "\\" at the end of one continues nothing.
  const comment = slashes(path) ? /^\s*\/\// : /^\s*#/;
  const code = text.replace(/\r/g, "").split("\n").filter((line) => !comment.test(line));
  const lines = code.join("\n").replace(/\\\n[ \t]*/g, " ").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    const key = yaml(path) && /^([ -]*)[\w"'-]+:\s+(\S.*)$/.exec(line);
    if (key && !key[2].startsWith("|")) {
      while (i + 1 < lines.length && (!lines[i + 1].trim() || indent(lines[i + 1]) > key[1].length)) line += ` ${lines[(i += 1)].trim()}`;
    }
    out.push(line.trim().replace(/\s+/g, " "));
  }
  return out;
}

/** The lines of `text` that are not in `allowed`. Every line of a gradle.properties counts, as it can be escaped. */
export function refused(path, text, allowed = []) {
  const all = /(^|\/)gradle\.properties$/.test(path);
  return logicalLines(path, text).filter((line) => {
    // A cache key only reads the files it names.
    const rest = yaml(path) ? line.replace(/hashFiles\([^()]*\)/g, "") : line;
    const found = all || RUN.test(rest) || NAME.test(rest) || (command(path) && COMMAND.test(rest)) || (buildFile(path) && LOADS.test(rest));
    return line && found && !allowed.includes(line);
  });
}
