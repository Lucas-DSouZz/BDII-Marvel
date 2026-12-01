import { escapeRegex, validOptionalDate, parseDate, validText, validRelationships } from "../utils.js";
import { validateReferences, insertRelationships } from "../mongoUtils.js";
import { nextId } from "../mongoUtils.js";

import { Router } from "express";

import {
    type Document,
    type Sort
} from "mongodb";

import { getString, isValidDate } from "../utils.js";
import { db, mongoClient } from "../db.js";

import {
    TIPOS_ALINHAMENTO,
    TIPOS_NIVEL_AMEACA,
    TIPOS_STATUS
} from "../enums.js";

const router = Router();

// ========================================
// FUNÇÕES AUXILIARES
// ========================================


















// Recuperar o codinome ativo mais recente.
function activeCodenameLookup(
    idField: string
): Document {
    return {
        $lookup: {
            from: "codinome",

            let: {
                individuoId: idField
            },

            pipeline: [
                {
                    $match: {
                        dataFim: null,

                        $expr: {
                            $eq: [
                                "$idIndividuo",
                                "$$individuoId"
                            ]
                        }
                    }
                },
                {
                    $addFields: {
                        dataInicioNula: {
                            $cond: [
                                {
                                    $eq: [
                                        {
                                            $ifNull: [
                                                "$dataInicio",
                                                null
                                            ]
                                        },
                                        null
                                    ]
                                },
                                1,
                                0
                            ]
                        }
                    }
                },
                {
                    $sort: {
                        dataInicioNula: 1,
                        dataInicio: -1,
                        id: -1
                    }
                },
                {
                    $limit: 1
                },
                {
                    $project: {
                        _id: 0,
                        codinome: 1
                    }
                }
            ],

            as: "codinomesAtivos"
        }
    };
}

function activeCodenameField(): Document {
    return {
        $ifNull: [
            {
                $arrayElemAt: [
                    "$codinomesAtivos.codinome",
                    0
                ]
            },
            null
        ]
    };
}

// Consultar relacionamentos comuns.
async function getRelated(
    collectionName: string,
    targetCollection: string,
    targetField: string,
    idIndividuo: number,
    projection: Document
): Promise<Document[]> {
    return db.collection(collectionName).aggregate([
        {
            $match: {
                idIndividuo
            }
        },
        {
            $lookup: {
                from: targetCollection,
                localField: targetField,
                foreignField: "id",
                as: "relacionado"
            }
        },
        {
            $unwind: "$relacionado"
        },
        {
            $project: {
                _id: 0,
                id: "$relacionado.id",
                nome: "$relacionado.nome",
                ...projection
            }
        },
        {
            $sort: { nome: 1 }
        }
    ]).toArray();
}

// Consultar aliados e inimigos nos dois sentidos.
async function getSocialRelationships(
    collectionName: string,
    idIndividuo: number
): Promise<Document[]> {
    return db.collection(collectionName).aggregate([
        {
            $match: {
                $or: [
                    { idIndividuo1: idIndividuo },
                    { idIndividuo2: idIndividuo }
                ]
            }
        },
        {
            $addFields: {
                outroId: {
                    $cond: [
                        {
                            $eq: [
                                "$idIndividuo1",
                                idIndividuo
                            ]
                        },
                        "$idIndividuo2",
                        "$idIndividuo1"
                    ]
                }
            }
        },
        {
            $lookup: {
                from: "individuo",
                localField: "outroId",
                foreignField: "id",
                as: "individuo"
            }
        },
        {
            $unwind: "$individuo"
        },

        activeCodenameLookup("$individuo.id"),

        {
            $project: {
                _id: 0,
                id: "$individuo.id",
                nome: "$individuo.nome",
                realidade: "$individuo.realidade",
                nivel_ameaca: "$individuo.nivelAmeaca",
                alinhamento: "$individuo.alinhamento",
                status: "$individuo.status",

                url_imagem: {
                    $ifNull: [
                        "$individuo.urlImagem",
                        null
                    ]
                },

                codinome: activeCodenameField()
            }
        },
        {
            $sort: { nome: 1 }
        }
    ]).toArray();
}

// ========================================
// LISTAGEM DE INDIVÍDUOS
// ========================================

router.get("/", async (req, res) => {
    try {
        const alinhamento =
            getString(req.query.alinhamento);

        const direcao =
            getString(req.query.direcao) ?? "ASC";

        const nascimentoDe =
            getString(req.query.nascimentoDe);

        const nascimentoAte =
            getString(req.query.nascimentoAte);

        const nivelAmeaca =
            getString(req.query.nivelAmeaca);

        const ordenarPor =
            getString(req.query.ordenarPor) ?? "nome";

        const q = getString(req.query.q);

        const realidade =
            getString(req.query.realidade);

        const status =
            getString(req.query.status);

        const sortColumns: Record<string, string> = {
            alinhamento: "alinhamentoOrdem",
            codinome: "codinomeAtivo",
            nascimento: "dataNascimento",
            nivel_ameaca: "nivelAmeacaOrdem",
            nome: "nome",
            realidade: "realidade",
            status: "statusOrdem"
        };

        if (
            !Object.hasOwn(sortColumns, ordenarPor) ||
            !["ASC", "DESC"].includes(direcao)
        ) {
            return res.status(400).json({
                message: "Invalid sorting parameters."
            });
        }

        const limit = Number(
            getString(req.query.limit) ?? 20
        );

        const offset = Number(
            getString(req.query.offset) ?? 0
        );

        if (
            !Number.isInteger(limit) ||
            !Number.isInteger(offset) ||
            limit < 1 ||
            limit > 100 ||
            offset < 0
        ) {
            return res.status(400).json({
                message: "Invalid pagination parameters."
            });
        }

        if (
            (nascimentoDe && !isValidDate(nascimentoDe)) ||
            (nascimentoAte && !isValidDate(nascimentoAte)) ||
            (
                nascimentoDe &&
                nascimentoAte &&
                nascimentoDe > nascimentoAte
            )
        ) {
            return res.status(400).json({
                message: "Invalid birth date parameters."
            });
        }

        const filter: Document = {};

        if (alinhamento) {
            filter.alinhamento = alinhamento;
        }

        if (nivelAmeaca) {
            filter.nivelAmeaca = nivelAmeaca;
        }

        if (realidade) {
            filter.realidade = realidade;
        }

        if (status) {
            filter.status = status;
        }

        if (nascimentoDe || nascimentoAte) {
            filter.dataNascimento = {};

            if (nascimentoDe) {
                filter.dataNascimento.$gte =
                    new Date(nascimentoDe);
            }

            if (nascimentoAte) {
                filter.dataNascimento.$lte =
                    new Date(nascimentoAte);
            }
        }

        // Pesquisa pelo nome ou qualquer codinome.
        if (q) {
            const regex = {
                $regex: escapeRegex(q),
                $options: "i"
            };

            const idsCodinomes = await db
                .collection("codinome")
                .distinct(
                    "idIndividuo",
                    { codinome: regex }
                );

            filter.$or = [
                { nome: regex },
                { id: { $in: idsCodinomes } }
            ];
        }

        const bioFields = [
            "humano",
            "mutante",
            "alienigena",
            "sintetico"
        ] as const;

        const selectedBioFilters = bioFields.filter(
            field => req.query[field] === "true"
        );

        // Pelo menos uma classificação selecionada.
        if (selectedBioFilters.length > 0) {
            filter.$and = [
                {
                    $or: selectedBioFilters.map(
                        field => ({ [field]: true })
                    )
                }
            ];
        }

        const sortColumn = sortColumns[ordenarPor]!;

        const direction: 1 | -1 =
            direcao === "ASC" ? 1 : -1;

        const sort: Sort = {
            bioOrder: 1,
            campoNulo: 1,
            [sortColumn]: direction,
            id: 1
        };

        const collection = db.collection("individuo");

        const total = await collection
            .countDocuments(filter);

        const results = await collection.aggregate([
            {
                $match: filter
            },

            activeCodenameLookup("$id"),

            {
                $addFields: {
                    codinomeAtivo:
                        activeCodenameField(),

                    alinhamentoOrdem: {
                        $indexOfArray: [
                            [...TIPOS_ALINHAMENTO],
                            "$alinhamento"
                        ]
                    },

                    nivelAmeacaOrdem: {
                        $indexOfArray: [
                            [...TIPOS_NIVEL_AMEACA],
                            "$nivelAmeaca"
                        ]
                    },

                    statusOrdem: {
                        $indexOfArray: [
                            [...TIPOS_STATUS],
                            "$status"
                        ]
                    },

                    // Priorizar quem atende a todos
                    // os filtros biológicos.
                    bioOrder:
                        selectedBioFilters.length > 0
                            ? {
                                $cond: [
                                    {
                                        $and:
                                            selectedBioFilters.map(
                                                field => ({
                                                    $eq: [
                                                        `$${field}`,
                                                        true
                                                    ]
                                                })
                                            )
                                    },
                                    0,
                                    1
                                ]
                            }
                            : { $literal: 0 }
                }
            },
            {
                $addFields: {
                    campoNulo: {
                        $cond: [
                            {
                                $eq: [
                                    {
                                        $ifNull: [
                                            `$${sortColumn}`,
                                            null
                                        ]
                                    },
                                    null
                                ]
                            },
                            1,
                            0
                        ]
                    }
                }
            },
            {
                $sort: sort
            },
            {
                $skip: offset
            },
            {
                $limit: limit + 1
            },
            {
                $project: {
                    _id: 0,
                    id: 1,
                    nome: 1,
                    realidade: 1,
                    alinhamento: 1,
                    status: 1,
                    nivel_ameaca: "$nivelAmeaca",
                    codinome: "$codinomeAtivo",

                    url_imagem: {
                        $ifNull: ["$urlImagem", null]
                    }
                }
            }
        ]).toArray();

        return res.json({
            items: results.slice(0, limit),
            total,
            limit,
            offset,
            hasMore: results.length > limit
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

// ========================================
// CADASTRO DE INDIVÍDUOS
// ========================================

router.post("/", async (req, res) => {
    const {
        nome,
        realidade,
        nivel_ameaca,
        alinhamento,
        status,
        data_nascimento,
        url_imagem,

        humano,
        documento,
        pais,

        mutante,
        fator_gatilho,
        descricao_mutacao,

        alienigena,
        especie,
        planeta_nativo,

        sintetico,
        fabricante,
        material,

        codinomes,
        habilidades,
        equipamentos,
        equipes,
        regioes,
        eventos,
        aliados,
        inimigos
    } = req.body ?? {};

    if (
        !validText(nome) ||
        !validText(realidade) ||
        !nivel_ameaca ||
        !alinhamento ||
        !status
    ) {
        return res.status(400).json({
            message: "Missing required fields."
        });
    }

    if (
        !TIPOS_ALINHAMENTO.some(
            value => value === alinhamento
        ) ||

        !TIPOS_NIVEL_AMEACA.some(
            value => value === nivel_ameaca
        ) ||

        !TIPOS_STATUS.some(
            value => value === status
        )
    ) {
        return res.status(400).json({
            message: "Invalid enum values."
        });
    }

    if (!validOptionalDate(data_nascimento)) {
        return res.status(400).json({
            message: "Invalid birth date."
        });
    }

    if (
        [
            humano,
            mutante,
            alienigena,
            sintetico
        ].some(value =>
            value != null &&
            typeof value !== "boolean"
        )
    ) {
        return res.status(400).json({
            message: "Invalid biological classification."
        });
    }

    if (
        [
            url_imagem,
            documento,
            pais,
            fator_gatilho,
            descricao_mutacao,
            especie,
            planeta_nativo,
            fabricante,
            material
        ].some(value =>
            value != null &&
            typeof value !== "string"
        )
    ) {
        return res.status(400).json({
            message: "Invalid individual attributes."
        });
    }

    if (
        !Array.isArray(codinomes) ||
        !Array.isArray(equipes) ||
        !Array.isArray(eventos) ||
        !validRelationships(habilidades) ||
        !validRelationships(equipamentos) ||
        !validRelationships(regioes) ||
        !validRelationships(aliados) ||
        !validRelationships(inimigos)
    ) {
        return res.status(400).json({
            message: "Invalid relationship data."
        });
    }

    for (const c of codinomes) {
        if (
            !c ||
            !validText(c.codinome) ||
            !validOptionalDate(c.data_inicio) ||
            !validOptionalDate(c.data_fim)
        ) {
            return res.status(400).json({
                message: "Invalid codename."
            });
        }
    }

    for (const e of equipes) {
        if (
            !e ||
            !Number.isSafeInteger(e.id) ||
            e.id <= 0 ||
            !validText(e.papel) ||
            !validOptionalDate(e.data_entrada) ||
            !validOptionalDate(e.data_saida)
        ) {
            return res.status(400).json({
                message: "Invalid team."
            });
        }
    }

    for (const e of eventos) {
        if (
            !e ||
            !Number.isSafeInteger(e.id) ||
            e.id <= 0 ||
            !validText(e.papel) ||
            !validText(e.resultado_individual)
        ) {
            return res.status(400).json({
                message: "Invalid event."
            });
        }
    }

    const idsEquipes = equipes.map(e => e.id);
    const idsEventos = eventos.map(e => e.id);

    if (
        new Set(idsEquipes).size !== idsEquipes.length ||
        new Set(idsEventos).size !== idsEventos.length ||

        new Set(
            codinomes.map(c => c.codinome.trim())
        ).size !== codinomes.length
    ) {
        return res.status(400).json({
            message: "Duplicate relationships."
        });
    }

    const session = mongoClient.startSession();

    try {
        let idIndividuo = 0;

        await session.withTransaction(async () => {

            // Validar todos os registros referenciados.

            await validateReferences(
                "habilidade",
                habilidades.map(h => h.id),
                session
            );

            await validateReferences(
                "equipamento",
                equipamentos.map(e => e.id),
                session
            );

            await validateReferences(
                "equipe",
                idsEquipes,
                session
            );

            await validateReferences(
                "regiao",
                regioes.map(r => r.id),
                session
            );

            await validateReferences(
                "evento",
                idsEventos,
                session
            );

            await validateReferences(
                "individuo",
                [
                    ...aliados.map(a => a.id),
                    ...inimigos.map(i => i.id)
                ],
                session
            );

            idIndividuo = await nextId(
                "individuo",
                session
            );

            // Cadastrar indivíduo.

            await db.collection("individuo").insertOne(
                {
                    id: idIndividuo,
                    nome: nome.trim(),
                    realidade: realidade.trim(),
                    nivelAmeaca: nivel_ameaca,
                    alinhamento,
                    status,

                    dataNascimento:
                        parseDate(data_nascimento),

                    humano: Boolean(humano),
                    mutante: Boolean(mutante),
                    alienigena: Boolean(alienigena),
                    sintetico: Boolean(sintetico),

                    urlImagem: url_imagem || null
                },
                { session }
            );

            // Classificações biológicas.

            if (humano) {
                await insertRelationships(
                    "humano",
                    [{
                        idIndividuo,
                        documento: documento || null,
                        pais: pais || null
                    }],
                    session
                );
            }

            if (mutante) {
                await insertRelationships(
                    "mutante",
                    [{
                        idIndividuo,

                        fatorGatilho:
                            fator_gatilho || null,

                        descricaoMutacao:
                            descricao_mutacao || null
                    }],
                    session
                );
            }

            if (alienigena) {
                await insertRelationships(
                    "alienigena",
                    [{
                        idIndividuo,
                        especie: especie || null,

                        planetaNativo:
                            planeta_nativo || null
                    }],
                    session
                );
            }

            if (sintetico) {
                await insertRelationships(
                    "sintetico",
                    [{
                        idIndividuo,
                        fabricante: fabricante || null,
                        material: material || null
                    }],
                    session
                );
            }

            // Codinomes.

            await insertRelationships(
                "codinome",
                codinomes.map(c => ({
                    idIndividuo,
                    codinome: c.codinome.trim(),

                    dataInicio:
                        parseDate(c.data_inicio),

                    dataFim:
                        parseDate(c.data_fim)
                })),
                session
            );

            // Habilidades.

            await insertRelationships(
                "individuoHabilidade",
                habilidades.map(h => ({
                    idIndividuo,
                    idHabilidade: h.id
                })),
                session
            );

            // Equipamentos.

            await insertRelationships(
                "individuoEquipamento",
                equipamentos.map(e => ({
                    idIndividuo,
                    idEquipamento: e.id
                })),
                session
            );

            // Equipes.

            await insertRelationships(
                "individuoEquipe",
                equipes.map(e => ({
                    idIndividuo,
                    idEquipe: e.id,
                    papel: e.papel.trim(),

                    dataEntrada:
                        parseDate(e.data_entrada),

                    dataSaida:
                        parseDate(e.data_saida)
                })),
                session
            );

            // Regiões.

            await insertRelationships(
                "individuoRegiao",
                regioes.map(r => ({
                    idIndividuo,
                    idRegiao: r.id
                })),
                session
            );

            // Eventos.

            await insertRelationships(
                "individuoEvento",
                eventos.map(e => ({
                    idIndividuo,
                    idEvento: e.id,
                    papel: e.papel.trim(),

                    resultadoIndividual:
                        e.resultado_individual.trim()
                })),
                session
            );

            // Aliados.

            await insertRelationships(
                "aliados",
                aliados.map(a => ({
                    idIndividuo1: idIndividuo,
                    idIndividuo2: a.id
                })),
                session
            );

            // Inimigos.

            await insertRelationships(
                "inimigos",
                inimigos.map(i => ({
                    idIndividuo1: idIndividuo,
                    idIndividuo2: i.id
                })),
                session
            );
        });

        return res.status(201).json({
            id: idIndividuo,
            message: "Individual created."
        });

    } catch (error) {
        console.error(error);

        if (
            error instanceof Error &&
            error.message.startsWith(
                "INVALID_REFERENCE:"
            )
        ) {
            return res.status(400).json({
                message: "Referenced record does not exist."
            });
        }

        if (
            (error as { code?: number }).code === 11000
        ) {
            return res.status(409).json({
                message: "Duplicate record. Please retry."
            });
        }

        return res.status(500).json({
            message: "Unable to create."
        });

    } finally {
        await session.endSession();
    }
});

// ========================================
// FILTROS DE INDIVÍDUOS
// ========================================

router.get("/filtros", async (_req, res) => {
    try {
        const realidades = await db
            .collection("individuo")
            .distinct(
                "realidade",
                { realidade: { $ne: null } }
            );

        return res.json({
            alinhamentos: [...TIPOS_ALINHAMENTO],
            niveis: [...TIPOS_NIVEL_AMEACA],

            realidades: realidades
                .filter(value =>
                    typeof value === "string"
                )
                .sort((a, b) =>
                    a.localeCompare(b, "pt-BR")
                ),

            status: [...TIPOS_STATUS]
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

// ========================================
// DETALHES DO INDIVÍDUO
// ========================================

router.get("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (
            !Number.isSafeInteger(id) ||
            id <= 0
        ) {
            return res.status(400).json({
                message: "Invalid ID."
            });
        }

        const individuo = await db
            .collection("individuo")
            .findOne(
                { id },
                {
                    projection: {
                        _id: 0
                    }
                }
            );

        if (!individuo) {
            return res.status(404).json({
                error: "Not found"
            });
        }

        const [
            equipamentos,
            equipes,
            eventos,
            habilidades,
            regioes,
            aliados,
            inimigos,
            codinomes,
            humano,
            mutante,
            alienigena,
            sintetico
        ] = await Promise.all([

            // Equipamentos.

            getRelated(
                "individuoEquipamento",
                "equipamento",
                "idEquipamento",
                id,
                {
                    tipo: {
                        $ifNull: [
                            "$relacionado.tipo",
                            null
                        ]
                    },

                    url_imagem: {
                        $ifNull: [
                            "$relacionado.urlImagem",
                            null
                        ]
                    }
                }
            ),

            // Equipes.

            getRelated(
                "individuoEquipe",
                "equipe",
                "idEquipe",
                id,
                {
                    papel: 1,
                    tipo: "$relacionado.tipo",

                    data_entrada: {
                        $ifNull: [
                            "$dataEntrada",
                            null
                        ]
                    },

                    data_saida: {
                        $ifNull: [
                            "$dataSaida",
                            null
                        ]
                    }
                }
            ),

            // Eventos.

            getRelated(
                "individuoEvento",
                "evento",
                "idEvento",
                id,
                {
                    papel: 1,

                    resultado_individual:
                        "$resultadoIndividual",

                    nivel_ameaca:
                        "$relacionado.nivelAmeaca",

                    data_inicio: {
                        $ifNull: [
                            "$relacionado.dataInicio",
                            null
                        ]
                    },

                    data_fim: {
                        $ifNull: [
                            "$relacionado.dataFim",
                            null
                        ]
                    }
                }
            ),

            // Habilidades.

            getRelated(
                "individuoHabilidade",
                "habilidade",
                "idHabilidade",
                id,
                {
                    origem: "$relacionado.origem"
                }
            ),

            // Regiões.

            getRelated(
                "individuoRegiao",
                "regiao",
                "idRegiao",
                id,
                {
                    realidade:
                        "$relacionado.realidade",

                    tipo: "$relacionado.tipo",

                    url_imagem: {
                        $ifNull: [
                            "$relacionado.urlImagem",
                            null
                        ]
                    }
                }
            ),

            // Aliados e inimigos.

            getSocialRelationships("aliados", id),

            getSocialRelationships("inimigos", id),

            // Histórico de codinomes.

            db.collection("codinome").aggregate([
                {
                    $match: {
                        idIndividuo: id
                    }
                },
                {
                    $project: {
                        _id: 0,
                        codinome: 1,

                        data_inicio: {
                            $ifNull: [
                                "$dataInicio",
                                null
                            ]
                        },

                        data_fim: {
                            $ifNull: [
                                "$dataFim",
                                null
                            ]
                        }
                    }
                },
                {
                    $sort: { codinome: 1 }
                }
            ]).toArray(),

            // Classificações biológicas.

            db.collection("humano").findOne(
                { idIndividuo: id }
            ),

            db.collection("mutante").findOne(
                { idIndividuo: id }
            ),

            db.collection("alienigena").findOne(
                { idIndividuo: id }
            ),

            db.collection("sintetico").findOne(
                { idIndividuo: id }
            )
        ]);

        return res.json({
            individuo: {
                id: individuo.id,
                nome: individuo.nome,
                realidade: individuo.realidade,
                nivel_ameaca: individuo.nivelAmeaca,
                alinhamento: individuo.alinhamento,
                status: individuo.status,

                data_nascimento:
                    individuo.dataNascimento ?? null,

                humano: individuo.humano,
                mutante: individuo.mutante,
                alienigena: individuo.alienigena,
                sintetico: individuo.sintetico,

                url_imagem:
                    individuo.urlImagem ?? null
            },

            equipamentos,
            equipes,
            eventos,
            habilidades,
            regioes,
            aliados,
            inimigos,
            codinomes,

            humano: humano
                ? {
                    documento: humano.documento ?? null,
                    pais: humano.pais ?? null
                }
                : undefined,

            mutante: mutante
                ? {
                    fator_gatilho:
                        mutante.fatorGatilho ?? null,

                    descricao_mutacao:
                        mutante.descricaoMutacao ?? null
                }
                : undefined,

            alienigena: alienigena
                ? {
                    especie: alienigena.especie ?? null,

                    planeta_nativo:
                        alienigena.planetaNativo ?? null
                }
                : undefined,

            sintetico: sintetico
                ? {
                    fabricante:
                        sintetico.fabricante ?? null,

                    material:
                        sintetico.material ?? null
                }
                : undefined
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

export default router;
