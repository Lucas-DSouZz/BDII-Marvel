
import "dotenv/config";

import { MongoClient } from "mongodb";

interface Counter {
    _id: string;
    seq: number;
}

async function main() {
    const uri = process.env.MONGODB_URI;
    const database = process.env.MONGODB_DB;

    if (!uri || !database) {
        throw new Error(
            "MongoDB environment variables not defined."
        );
    }

    if (database !== "MarvelDB_v2") {
        throw new Error(
            "Unexpected database. Operation cancelled."
        );
    }

    const client = new MongoClient(uri);
    const apply = process.argv.includes("--apply");

    try {
        await client.connect();

        const db = client.db(database);

        const collections = [
            "aliados",
            "alienigena",
            "codinome",
            "coligacao",
            "declaraGuerra",
            "dependenciaEquipamento",
            "dependenciaHabilidade",
            "equipamento",
            "equipe",
            "equipeColigacao",
            "evento",
            "eventoRegiao",
            "guerra",
            "habilidade",
            "humano",
            "individuo",
            "individuoEquipamento",
            "individuoEquipe",
            "individuoEvento",
            "individuoHabilidade",
            "individuoRegiao",
            "inimigos",
            "mutante",
            "regiao",
            "sintetico"
        ];

        const existing = new Set(
            (await db.listCollections().toArray())
                .map(collection => collection.name)
        );

        const counters =
            db.collection<Counter>("counters");

        const results = [];

        for (const name of collections) {

            if (!existing.has(name)) {
                throw new Error(
                    `Missing collection: ${name}`
                );
            }

            const last = await db
                .collection(name)
                .find({})
                .sort({ id: -1 })
                .limit(1)
                .next();

            const maxId = Number(last?.id ?? 0);

            const current = await counters.findOne({
                _id: name
            });

            const currentSeq = current?.seq ?? 0;

            if (
                !Number.isSafeInteger(maxId) ||
                maxId < 0 ||
                !Number.isSafeInteger(currentSeq) ||
                currentSeq < 0
            ) {
                throw new Error(
                    `Invalid counter value: ${name}`
                );
            }

            const sequence = Math.max(
                maxId,
                currentSeq
            );

            results.push({
                colecao: name,
                maiorId: maxId,
                contadorAtual: currentSeq,
                novoContador: sequence,
                proximoId: sequence + 1
            });
        }

        console.table(results);

        if (!apply) {
            console.log("\nSimulacao concluida.");
            console.log("Nenhum dado foi alterado.");
            return;
        }

        for (const item of results) {

            await counters.updateOne(
                { _id: item.colecao },
                {
                    $max: {
                        seq: item.novoContador
                    }
                },
                { upsert: true }
            );

            console.log(
                `[OK] Contador: ${item.colecao}`
            );
        }

        console.log(
            "\nContadores configurados com sucesso!"
        );

    } finally {
        await client.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
