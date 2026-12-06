import { seed } from "../lib/seed";

seed()
  .then(() => {
    console.log("Seed complete: TAICON company, 4 users, master data starter values.");
    console.log("Log in as chief.admin / Taicon2026! (change the password on first use).");
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
