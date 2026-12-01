
import "dotenv/config";
import { MongoClient, type Db } from "mongodb";

const uri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DB;

const ids = {
    equipamento: 900001,
    habilidadeA: 900002,
    habilidadeB: 900003,
    habilidadeC: 900004,
    habilidadeD: 900005,
    dependenciaEquipamento: 900006,
    dependenciaAB: 900007,
    dependenciaCD: 900008
};

function sleep(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitUntil(
    condition: () => Promise<boolean>,
    timeout = 60000
) {
    const start = Date.now();

    while (Date.now() - start < timeout) {
        if (await condition()) {
            return true;
        }

        await sleep(2000);
    }

    return false;
}

async function testTriggers() {
    if (!uri) {
        throw new Error("MONGODB_URI não definida.");
    }

    if (databaseName !== "MarvelDB_v2") {
        throw new Error("Banco de testes incorreto.");
    }

    const client = new MongoClient(uri);

    try {
        await client.connect();

        const db: Db = client.db(databaseName);

        const equipamentos = db.collection("equipamento");
        const habilidades = db.collection("habilidade");
        const depEquip = db.collection("dependenciaEquipamento");
        const depHab = db.collection("dependenciaHabilidade");

        // Verificar se os IDs de teste estão disponíveis.
        const reservedIds = Object.values(ids);

        const collections = await db.listCollections().toArray();

        for (const collection of collections) {
            const existing = await db
                .collection(collection.name)
                .countDocuments({
                    id: { $in: reservedIds }
                });

            if (existing > 0) {
                throw new Error(
                    `IDs de teste já utilizados em ${collection.name}.`
                );
            }
        }

        // Verificar referências preexistentes.
        for (const collection of [
            "dependenciaHabilidade",
            "dependenciaEquipamento",
            "individuoHabilidade",
            "individuoEquipamento"
        ]) {
            const existing = await db
                .collection(collection)
                .countDocuments({
                    $or: [
                        { idHabilidade: { $in: reservedIds } },
                        { idEquipamento: { $in: reservedIds } },
                        { idHabDependente: { $in: reservedIds } },
                        { idHabRequisito: { $in: reservedIds } }
                    ]
                });

            if (existing > 0) {
                throw new Error(
                    "Referências preexistentes aos IDs de teste."
                );
            }
        }

        console.log("IDs de teste disponíveis.");

        // =====================================
        // TESTE 1: HABILIDADE -> HABILIDADE
        // =====================================

        console.log("\nTESTE 1: Exclusão de habilidade");

        await habilidades.insertMany([
            {
                id: ids.habilidadeA,
                nome: "__TESTE_HABILIDADE_A",
                origem: "Teste"
            },
            {
                id: ids.habilidadeB,
                nome: "__TESTE_HABILIDADE_B",
                origem: "Teste"
            }
        ]);

        await depHab.insertOne({
            id: ids.dependenciaAB,
            idHabRequisito: ids.habilidadeA,
            idHabDependente: ids.habilidadeB
        });

        console.log("Documentos fictícios criados.");

        await habilidades.deleteOne({
            id: ids.habilidadeA,
            nome: "__TESTE_HABILIDADE_A"
        });

        console.log("Habilidade A excluída.");
        console.log("Aguardando execução do trigger...");

        const test1 = await waitUntil(async () => {
            const dependent = await habilidades.findOne({
                id: ids.habilidadeB
            });

            const relationship = await depHab.findOne({
                id: ids.dependenciaAB
            });

            return !dependent && !relationship;
        });

        console.log(
            test1
                ? "[OK] TESTE 1 APROVADO!"
                : "[ERRO] TESTE 1 FALHOU!"
        );

        if (!test1) {
            throw new Error(
                "Investigue o primeiro teste antes de continuar."
            );
        }

        // =====================================
        // TESTE 2: EQUIPAMENTO -> HABILIDADES
        // =====================================

        console.log("\nTESTE 2: Exclusão de equipamento");

        await equipamentos.insertOne({
            id: ids.equipamento,
            nome: "__TESTE_EQUIPAMENTO"
        });

        await habilidades.insertMany([
            {
                id: ids.habilidadeC,
                nome: "__TESTE_HABILIDADE_C",
                origem: "Teste"
            },
            {
                id: ids.habilidadeD,
                nome: "__TESTE_HABILIDADE_D",
                origem: "Teste"
            }
        ]);

        await depEquip.insertOne({
            id: ids.dependenciaEquipamento,
            idEquipamento: ids.equipamento,
            idHabilidade: ids.habilidadeC
        });

        await depHab.insertOne({
            id: ids.dependenciaCD,
            idHabRequisito: ids.habilidadeC,
            idHabDependente: ids.habilidadeD
        });

        console.log("Documentos fictícios criados.");

        await equipamentos.deleteOne({
            id: ids.equipamento,
            nome: "__TESTE_EQUIPAMENTO"
        });

        console.log("Equipamento excluído.");
        console.log("Aguardando exclusões em cadeia...");

        const test2 = await waitUntil(async () => {
            const remaining = await habilidades.countDocuments({
                id: {
                    $in: [
                        ids.habilidadeC,
                        ids.habilidadeD
                    ]
                }
            });

            const relationEquip = await depEquip.findOne({
                id: ids.dependenciaEquipamento
            });

            const relationHab = await depHab.findOne({
                id: ids.dependenciaCD
            });

            return remaining === 0 &&
                !relationEquip &&
                !relationHab;
        });

        console.log(
            test2
                ? "[OK] TESTE 2 APROVADO!"
                : "[ERRO] TESTE 2 FALHOU!"
        );

        console.log("\nRESUMO DOS TESTES");

        console.table([
            {
                teste: "Habilidade -> Habilidade",
                resultado: test1 ? "OK" : "ERRO"
            },
            {
                teste: "Equipamento -> Habilidades",
                resultado: test2 ? "OK" : "ERRO"
            }
        ]);

        if (test1 && test2) {
            console.log(
                "\nTODOS OS TESTES FORAM APROVADOS!"
            );
        } else {
            process.exitCode = 1;
        }

    } finally {
        await client.close();
    }
}

testTriggers().catch(error => {
    console.error("Erro:", error.message);
    process.exitCode = 1;
});
