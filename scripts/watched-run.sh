#!/usr/bin/env bash
# Sourced by scripts/retry-download.sh and scripts/gradle-resolve-deps.sh (#1194): runs one download with a time
# limit and shows its output while it runs. Plain bash, because macOS has no `timeout` and the scripts also run in
# Git Bash on Windows.

# Removes the query string of every address, so a signed link never reaches the log.
redact() { sed -E 's#(https?://[^ ?"'\'']+)\?[^ "'\'']*#\1?<redacted>#g'; }

# What is shown of the log while the command runs; a caller may replace it.
watched_show() { redact; }

# watched_run <seconds> <log file> <stdout file> <command> [args...]
# The command's stderr goes to the log, its stdout to the stdout file (the same file, to show both). New lines of
# the log are printed to stderr as they come: whole lines only, so an address is never cut before it is redacted. A
# carriage return (a progress bar) counts as a line end. Returns the command's status, or 124 when the limit was
# reached: then the command and every process it started are ended.
watched_run() {
  local limit=$1 log=$2 out=$3 shown=0 lines pid status end late=0
  shift 3
  : >"$log"
  : >"$out"
  end=$((SECONDS + limit))
  # Job control gives the command a process group of its own, which is what gets ended.
  set -m
  "$@" >>"$out" 2>>"$log" </dev/null &
  pid=$!
  set +m
  watched_pid=$pid
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$SECONDS" -ge "$end" ]; then
      late=1
      kill -TERM -- "-$pid" 2>/dev/null
      for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 -- "-$pid" 2>/dev/null || break; sleep 0.5; done
      kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null
      break
    fi
    sleep 0.2
    lines=$(tr '\r' '\n' <"$log" | wc -l)
    if [ "$lines" -gt "$shown" ]; then
      tr '\r' '\n' <"$log" | sed -n "$((shown + 1)),$((lines))p" | watched_show >&2
      shown=$((lines))
    fi
  done
  # After the limit there is nothing to wait for: a process that cannot be ended must not hold this up.
  if [ "$late" -eq 0 ]; then wait "$pid" 2>/dev/null; status=$?; else status=124; fi
  watched_pid=""
  tr '\r' '\n' <"$log" | sed -n "$((shown + 1)),\$p" | watched_show >&2
  return "$status"
}

# A cancelled job must not leave the command running: it has a process group of its own.
watched_pid=""
watched_stop() { [ -z "$watched_pid" ] || kill -TERM -- "-$watched_pid" 2>/dev/null; }
trap 'watched_stop; exit 130' INT
trap 'watched_stop; exit 143' TERM

# The last address in what it reads, without its query.
last_address() { grep -Eo 'https?://[^ "'\''<>)]+' | tail -n 1 | sed 's/?.*//'; }
