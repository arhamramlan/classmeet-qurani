// Import Firebase SDK v10 (Modular CDN)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase,
  ref,
  set,
  get,
  update,
  onValue,
  serverTimestamp,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// GANTI dengan konfigurasi proyek Firebase Anda dari Firebase Console
const firebaseConfig = {
  apiKey: "AIzaSyDqDq8AtB18u_ujd3riROZPXiipzIyb684",
  authDomain: "classmeet-qur-ani.firebaseapp.com",
  databaseURL: "https://classmeet-qur-ani-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "classmeet-qur-ani",
  storageBucket: "classmeet-qur-ani.firebasestorage.app",
  messagingSenderId: "754352281283",
  appId: "1:754352281283:web:5361ec5fa4d54bdf1bb476"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

export { db, ref, set, get, update, onValue, serverTimestamp, runTransaction };
