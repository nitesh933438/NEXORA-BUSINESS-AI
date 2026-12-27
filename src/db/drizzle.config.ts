import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";

dotenv.config();

const connectionString = process.env.DATABASE_URL;
const sqlHost = process.env.SQL_HOST;
const sqlDbName = process.env.SQL_DB_NAME;
const user = process.env.SQL_USER;
const password = process.env.SQL_PASSWORD;

if (!connectionString && !sqlHost) {
  throw new Error("Set DATABASE_URL or SQL_HOST in environment variables.");
}
if (!connectionString && (!sqlDbName || !user || !password)) {
  throw new Error("Set DATABASE_URL or all of SQL_DB_NAME, SQL_USER and SQL_PASSWORD.");
}
if (user) console.log(`Using user: ${user} to connect to database.`);

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["public"],
  dbCredentials: connectionString
    ? { url: connectionString, ssl: process.env.DB_SSL === 'true' }
    : {
        host: sqlHost!,
        user: user!,
        password: password!,
        database: sqlDbName!,
        ssl: process.env.DB_SSL === 'true',
      },
  verbose: true,
});
