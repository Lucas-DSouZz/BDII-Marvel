
import "dotenv/config";
import pg from "pg";
import fs from "node:fs/promises";

const { Pool } = pg;

async function inspectTriggers() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
        throw new Error(
            "DATABASE_URL não definida no .env."
        );
    }

    const pool = new Pool({
        connectionString,
        ssl: {
            rejectUnauthorized: false
        }
    });

    try {
        console.log("Conectando ao PostgreSQL...");

        await pool.query("SELECT 1");

        console.log("Conexão realizada com sucesso!");

        const result = await pool.query(`
            SELECT
                n.nspname AS schema,
                c.relname AS tabela,
                t.tgname AS trigger,
                pg_get_triggerdef(t.oid) AS definicao,
                pg_get_functiondef(t.tgfoid) AS funcao
            FROM pg_trigger t
            JOIN pg_class c
                ON t.tgrelid = c.oid
            JOIN pg_namespace n
                ON c.relnamespace = n.oid
            WHERE NOT t.tgisinternal
              AND n.nspname NOT IN (
                  'pg_catalog',
                  'information_schema'
              )
            ORDER BY n.nspname, c.relname, t.tgname;
        `);

        console.log(
            "\nTotal de triggers encontrados:",
            result.rows.length
        );

        console.table(
            result.rows.map(row => ({
                schema: row.schema,
                tabela: row.tabela,
                trigger: row.trigger
            }))
        );

        await fs.writeFile(
            "scripts/postgresql-triggers.json",
            JSON.stringify(result.rows, null, 2),
            "utf-8"
        );

        console.log(
            "\nDefinições salvas em:"
        );

        console.log(
            "scripts/postgresql-triggers.json"
        );

    } finally {
        await pool.end();
    }
}

inspectTriggers().catch(error => {
    console.error("Erro:", error.message);
    process.exitCode = 1;
});
