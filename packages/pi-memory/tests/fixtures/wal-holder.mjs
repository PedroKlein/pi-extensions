import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(process.argv[2]);
db.exec("PRAGMA journal_mode = DELETE; CREATE TABLE holder (value); BEGIN IMMEDIATE");
db.exec("INSERT INTO holder VALUES (1); PRAGMA locking_mode = EXCLUSIVE");
process.send({ phase: "ready" });
let timer;
process.on("message", (message) => {
  if (message.phase === "start") {
    timer = setTimeout(() => {
      // Exclusive locking mode retains the promoted lock across COMMIT.
      db.exec("COMMIT");
      process.send({ phase: "exclusive" });
    }, message.delay);
  } else if (message.phase === "stop") {
    clearTimeout(timer);
    if (db.isTransaction) db.exec("ROLLBACK");
    db.close();
    process.disconnect();
  }
});
