
import "dotenv/config";
import pg from "pg";
import fs from "node:fs/promises";

const { Pool } = pg;

async function inspectConstraints() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
        throw new Error("DATABASE_URL não definida.");
    }

    const pool = new Pool({
        connectionString
    });

    try {
        const result = await pool.query(`
            SELECT
                n.nspname AS schema,
                c.relname AS tabela,
                con.conname AS nome,
                CASE con.contype
                    WHEN 'p' THEN 'PRIMARY KEY'
                    WHEN 'f' THEN 'FOREIGN KEY'
                    WHEN 'u' THEN 'UNIQUE'
                    WHEN 'c' THEN 'CHECK'
                    WHEN 'x' THEN 'EXCLUSION'
                    ELSE con.contype::text
                END AS tipo,
                pg_get_constraintdef(con.oid) AS definicao
            FROM pg_constraint con
            JOIN pg_class c
                ON con.conrelid = c.oid
            JOIN pg_namespace n
                ON c.relnamespace = n.oid
            WHERE n.nspname = 'public'
            ORDER BY c.relname, con.contype, con.conname;
        `);

        console.log(
            "Total de restrições:",
            result.rows.length
        );

        console.table(
            result.rows.map(row => ({
                tabela: row.tabela,
                nome: row.nome,
                tipo: row.tipo
            }))
        );

        await fs.writeFile(
            "scripts/postgresql-constraints.json",
            JSON.stringify(result.rows, null, 2),
            "utf-8"
        );

        console.log(
            "\nRestrições salvas em:"
        );

        console.log(
            "scripts/postgresql-constraints.json"
        );

    } finally {
        await pool.end();
    }
}

inspectConstraints().catch(error => {
    console.error("Erro:", error.message);
    process.exitCode = 1;
});
