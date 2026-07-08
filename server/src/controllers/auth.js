import * as authService from '../services/auth.service.js';
import { string, password as passwordValidator } from '../shared/validate.js';

/** Promisifies req.session.regenerate (session-fixation defense on login). */
function regenerate(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

/** Promisifies req.session.destroy (used on logout). */
function destroy(req) {
  return new Promise((resolve, reject) => {
    req.session.destroy((err) => (err ? reject(err) : resolve()));
  });
}

export async function login(req, res) {
  const username = string(req.body.username, 'username');
  const password = string(req.body.password, 'password');

  const user = await authService.login(username, password);

  // Fresh session ID before writing the authenticated user in — never reuse
  // a pre-login session ID (session-fixation defense).
  await regenerate(req);
  req.session.user = user;

  res.status(200).json(user);
}

export async function logout(req, res) {
  await destroy(req);
  res.clearCookie('connect.sid');
  res.status(204).end();
}

export async function me(req, res) {
  res.status(200).json(req.session.user);
}

export async function changePassword(req, res) {
  const current_password = string(req.body.current_password, 'current_password');
  const new_password = passwordValidator(req.body.new_password, 'new_password');

  await authService.changePassword(req.session.user.staff_id, current_password, new_password);
  res.status(204).end();
}

export default { login, logout, me, changePassword };
