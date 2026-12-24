// What a recent Ubuntu needs before the app's first start, one line in the Linux archive beside the app
// (#1310). Chromium's sandbox needs either unprivileged user namespaces, which Ubuntu 23.10 and later
// restrict, or its helper in this folder owned by root with the set-user-ID bit. An archive cannot carry
// that, so the user sets it. The app never runs without the sandbox instead.

export const UBUNTU_FILE = "README.txt";
export const UBUNTU_TEXT =
  "Ubuntu 23.10 or later: before the first start, open a terminal in this folder and run: sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox\n";
