// Finds every line that could change how Gradle checks what it downloads (#1194): a line that runs Gradle, or that
// names one of its settings, environment variables, start scripts or the list of checksums. The caller decides which
// exact lines are fine; anything else is refused, so a new way to write an old thing is refused too.
const RUNS = String.raw`(?<![\w.-])gradlew?(?:\.bat)?(?![\w./-])|gradle-wrapper\.jar|GradleWrapperMain|uses:\s*["']?gradle\/`;
const SETTINGS = String.raw`dependency\W{0,3}verification|verification-metadata|startParameter|systemProp\.|gradle\.properties|init\.d\b|init\.gradle`;
const VARIABLES = String.raw`(?:GRADLE|JAVA|JAVA_TOOL)_OPT|ORG_GRADLE_PROJECT|GRADLE_USER_HOME|(?<!import )org\.gradle\.`;
// "Gradle" with a capital is prose; the settings are read in any case.
const RUN = new RegExp(RUNS);
const NAME = new RegExp(`${SETTINGS}|${VARIABLES}`, "i");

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
    return line && (all || (RUN.test(rest) || NAME.test(rest))) && !allowed.includes(line);
  });
}
