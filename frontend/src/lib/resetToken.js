/**
 * The password-reset token from an emailed link (/login#reset=…).
 *
 * Imported before anything else in main.jsx so the token leaves the address bar
 * before analytics, or anything else that reads the address, has started. It is
 * kept in memory only.
 */
let token = null;
if (typeof window !== "undefined") {
  const found = /[#&]reset=([\w-]{20,})/.exec(window.location.hash);
  if (found) {
    token = found[1];
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
}

export const resetToken = () => token;
export const clearResetToken = () => { token = null; };
