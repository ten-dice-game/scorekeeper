// Which Firebase project this page talks to.
// These are an address, not a password. The locked-down rules and the private group link protect the games.
export const firebaseConfig = {
  apiKey: 'AIzaSyDfZUrJUN0kjMtFsktZM7f0XELIXGgsVDI',
  databaseURL: 'https://ten-dice-default-rtdb.firebaseio.com',
  projectId: 'ten-dice',
  appId: '1:367079799436:web:8794273d027d33717dd9a9'
};
// The one admin account. This is only its name; the password is set in Firebase and is never stored here.
export const ADMIN = 'ten-dice-admin@example.com';
