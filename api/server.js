import express from "express";
import pg from "pg";

const app = express();
const pool = new pg.Pool(); // lee PGHOST, PGUSER, etc.
pool.on("error", (err) => console.error("Error de base:", err.message));

app.get("/health", async (req, res) => {
  try {
    await pool.query("select 1");
    res.json({ api: "ok", db: "ok" });
  } catch (err) {
    console.error(err.message);
    res.status(503).json({ api: "ok", db: "error" });
  }
});

app.listen(4000, () => console.log("API en el puerto 4000"));
