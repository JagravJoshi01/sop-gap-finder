// Shared database connection. Reads SUPABASE_DB_URL from .env. Never logs it.
require("dotenv").config();
const { Client } = require("pg");

async function connect() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) {
    throw new Error("SUPABASE_DB_URL is missing. Add it to .env (see .env.example).");
  }
  const client = new Client({
    connectionString: url,
    ssl: { rejectUnauthorized: false },
  });
  try {
    await client.connect();
  } catch (err) {
    // Print only the error code/message, never the connection string.
    throw new Error(`Could not connect to the database: ${err.code || ""} ${err.message}`);
  }
  return client;
}

module.exports = { connect };
