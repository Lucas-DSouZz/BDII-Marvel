
import "dotenv/config";
import { MongoClient } from "mongodb";
import fs from "node:fs/promises";

interface Constraint {
    schema: string;
    tabela: string;
    nome: string;
    tipo: string;
    definicao: string;
}

function toCamelCase(value: string): string {
    return value.replace(/_([a-z])/g, (_, letter) =>
        letter.toUpperCase()
    );
}

async function validateReferences() {
    const uri = process.env.MONGODB_URI;
    const databaseName = process.env.MONGODB_DB;

    if (!uri) {
        throw new Error("MONGODB_URI não definida.");
    }

    if (databaseName !== "MarvelDB_v2") {
        throw new Error("Banco de destino incorreto.");
    }

    const constraints: Constraint[] = JSON.parse(
        await fs.readFile(
            "scripts/postgresql-constraints.json",
            "utf-8"
        )
    );

    const foreignKeys = constraints.filter(
        item => item.tipo === "FOREIGN KEY"
    );

    const client = new MongoClient(uri);

    try {
        await client.connect();

        const db = client.db(databaseName);

        const results = [];

        let totalReferences = 0;
        let totalInvalid = 0;

        for (const constraint of foreignKeys) {
            const match = constraint.definicao.match(
                /^FOREIGN KEY \((\w+)\) REFERENCES (\w+)\((\w+)\)/
            );

            if (!match) {
                throw new Error(
                    `FK não reconhecida: ${constraint.nome}`
                );
            }

            const sourceCollection = toCamelCase(
                constraint.tabela
            );

            const sourceField = toCamelCase(match[1]!);

            const targetCollection = toCamelCase(match[2]!);

            const targetField = toCamelCase(match[3]!);

            const collection = db.collection(
                sourceCollection
            );

            const references = await collection
                .countDocuments({
                    [sourceField]: { $ne: null }
                });

            const invalid = await collection.aggregate([
                {
                    $match: {
                        [sourceField]: { $ne: null }
                    }
                },
                {
                    $lookup: {
                        from: targetCollection,
                        localField: sourceField,
                        foreignField: targetField,
                        as: "referencia"
                    }
                },
                {
                    $match: {
                        referencia: { $size: 0 }
                    }
                },
                {
                    $project: {
                        _id: 0,
                        id: 1,
                        [sourceField]: 1
                    }
                }
            ]).toArray();

            if (invalid.length > 0) {
                console.error(
                    `Referências inválidas em ${sourceCollection}:`,
                    invalid
                );
            }

            totalReferences += references;
            totalInvalid += invalid.length;

            results.push({
                colecao: sourceCollection,
                campo: sourceField,
                destino: targetCollection,
                referencias: references,
                invalidas: invalid.length,
                status: invalid.length === 0
                    ? "OK"
                    : "ERRO"
            });
        }

        console.table(results);

        console.log("\nResumo da validação:");

        console.log(
            "Chaves estrangeiras:",
            foreignKeys.length
        );

        console.log(
            "Referências verificadas:",
            totalReferences
        );

        console.log(
            "Referências inválidas:",
            totalInvalid
        );

        if (totalInvalid === 0) {
            console.log(
                "\nINTEGRIDADE REFERENCIAL VALIDADA!"
            );
        } else {
            console.error(
                "\nForam encontradas inconsistências."
            );

            process.exitCode = 1;
        }

    } finally {
        await client.close();
    }
}

validateReferences().catch(error => {
    console.error("Erro:", error.message);
    process.exitCode = 1;
});
