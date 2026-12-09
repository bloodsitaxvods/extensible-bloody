// Firebase Auth falso para pruebas. La configuración la pone el test en window.__TESTAUTH:
// { google: { uid, email } | null, counter: { email, password, uid } }
const T = () => window.__TESTAUTH || {};
const subs = new Set();
const authObj = { currentUser: null };
function emit() { subs.forEach((cb) => { try { cb(authObj.currentUser); } catch (e) { console.error(e); } }); }
async function setUser(u) {
  authObj.currentUser = u;
  await window.__fb("setAuth", u ? u.uid : null);
  emit();
}
export function getAuth() { return authObj; }
export class GoogleAuthProvider {}
export function onAuthStateChanged(a, cb) {
  subs.add(cb);
  setTimeout(() => cb(authObj.currentUser), 0);
  return () => subs.delete(cb);
}
export async function signInWithPopup() {
  const g = T().google;
  if (!g) throw Object.assign(new Error("cancelado"), { code: "auth/popup-closed-by-user" });
  await setUser({ uid: g.uid, email: g.email });
  return { user: authObj.currentUser };
}
export const signInWithRedirect = signInWithPopup;
export async function signInWithEmailAndPassword(a, email, password) {
  const c = T().counter || {};
  if (email !== c.email || password !== c.password) throw Object.assign(new Error("bad"), { code: "auth/wrong-password" });
  await setUser({ uid: c.uid, email });
  return { user: authObj.currentUser };
}
export async function signOut() { await setUser(null); }
