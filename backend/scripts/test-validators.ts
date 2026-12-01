
import {
    db,
    mongoClient,
    connectMongoDB
} from "../src/db.js";

import {
    MongoServerError,
    type Document
} from "mongodb";

interface ValidationTest {
    name: string;
    collection: string;
    update: Document;
}

const tests: ValidationTest[] = [
    {
        name: "ENUM - Alinhamento",
        collection: "individuo",
        update: {
            $set: { alinhamento: "INVALIDO" }
        }
    },
    {
        name: "ENUM - Nivel de ameaca do individuo",
        collection: "individuo",
        update: {
            $set: { nivelAmeaca: "INVALIDO" }
        }
    },
    {
        name: "ENUM - Status",
        collection: "individuo",
        update: {
            $set: { status: "INVALIDO" }
        }
    },
    {
        name: "ENUM - Tipo de equipe",
        collection: "equipe",
        update: {
            $set: { tipo: "INVALIDO" }
        }
    },
    {
        name: "ENUM - Nivel de ameaca do evento",
        collection: "evento",
        update: {
            $set: { nivelAmeaca: "INVALIDO" }
        }
    },
    {
        name: "ENUM - Nivel de influencia",
        collection: "equipeColigacao",
        update: {
            $set: { nivelInfluencia: "INVALIDO" }
        }
    },
    {
        name: "NOT NULL - Nome nulo",
        collection: "individuo",
        update: {
            $set: { nome: null }
        }
    },
    {
        name: "NOT NULL - Campo obrigatorio ausente",
        collection: "individuo",
        update: {
            $unset: { nome: "" }
        }
    },
    {
        name: "CHECK - Coligacoes diferentes",
        collection: "declaraGuerra",
        update: [
            {
                $set: {
                    idColigacao2: "$idColigacao1"
                }
            }
        ] as unknown as Document
    }
];

async function main() {
    await connectMongoDB();

    if (db.databaseName !== "MarvelDB_v2") {
        throw new Error("Banco incorreto.");
    }

    const results = [];

    for (const test of tests) {

        const collection = db.collection(test.collection);

        const original = await collection.findOne({});

        if (!original) {
            throw new Error(
                `Colecao vazia: ${test.collection}`
            );
        }

        const session = mongoClient.startSession();

        let rejected = false;
        let errorCode: number | undefined;

        try {

            session.startTransaction();

            await collection.updateOne(
                { _id: original._id },
                test.update,
                { session }
            );

        } catch (error) {

            if (error instanceof MongoServerError) {
                errorCode = error.code;

                // Codigo 121: Document failed validation
                rejected = error.code === 121;

                if (!rejected) {
                    console.error(error.message);
                }

            } else {
                throw error;
            }

        } finally {

            if (session.inTransaction()) {
                await session.abortTransaction();
            }

            await session.endSession();
        }

        results.push({
            teste: test.name,
            colecao: test.collection,
            codigo: errorCode ?? "-",
            status: rejected ? "OK" : "ERRO"
        });
    }

    console.table(results);

    const approved = results.filter(
        result => result.status === "OK"
    ).length;

    console.log("\n=== RESUMO ===");

    console.log(
        `Testes aprovados: ${approved}/${tests.length}`
    );

    if (approved === tests.length) {

        console.log(
            "\n[OK] Todos os validators testados foram aprovados."
        );

    } else {

        console.log(
            "\n[ERRO] Existem validators com problemas."
        );

        process.exitCode = 1;
    }
}

main()
    .catch(error => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoClient.close();
    });
