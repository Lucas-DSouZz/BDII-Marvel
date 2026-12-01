import { escapeRegex, validOptionalDate, parseDate } from "../utils.js";
import { nextId } from "../mongoUtils.js";

import { Router } from "express";

import {
    type Document,
    type Sort
} from "mongodb";

import { getString, isValidDate } from "../utils.js";
import { db, mongoClient } from "../db.js";

import {
    TIPOS_EQUIPE,
    TIPOS_INFLUENCIA
} from "../enums.js";

const router = Router();









// ========================================
// LISTAGEM DE EQUIPES
// ========================================

router.get("/", async (req, res) => {
    try {
        const direcao =
            getString(req.query.direcao) ?? "ASC";

        const fundacaoDe =
            getString(req.query.fundacaoDe);

        const fundacaoAte =
            getString(req.query.fundacaoAte);

        const ordenarPor =
            getString(req.query.ordenarPor) ?? "nome";

        const q = getString(req.query.q);
        const tipo = getString(req.query.tipo);

        const sortColumns: Record<string, string> = {
            fundacao: "dataFundacao",
            nome: "nome",
            qnt_individuo: "qnt_individuo",
            tipo: "tipoOrdem"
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
            (fundacaoDe && !isValidDate(fundacaoDe)) ||
            (fundacaoAte && !isValidDate(fundacaoAte)) ||
            (
                fundacaoDe &&
                fundacaoAte &&
                fundacaoDe > fundacaoAte
            )
        ) {
            return res.status(400).json({
                message: "Invalid foundation date parameters."
            });
        }

        const filter: Document = {};

        if (q) {
            filter.nome = {
                $regex: escapeRegex(q),
                $options: "i"
            };
        }

        if (tipo) {
            filter.tipo = tipo;
        }

        if (fundacaoDe || fundacaoAte) {
            filter.dataFundacao = {};

            if (fundacaoDe) {
                filter.dataFundacao.$gte =
                    new Date(fundacaoDe);
            }

            if (fundacaoAte) {
                filter.dataFundacao.$lte =
                    new Date(fundacaoAte);
            }
        }

        const sortColumn = sortColumns[ordenarPor]!;

        const direction: 1 | -1 =
            direcao === "ASC" ? 1 : -1;

        const sort: Sort = {
            campoNulo: 1,
            [sortColumn]: direction,
            id: 1
        };

        const collection = db.collection("equipe");

        const total = await collection
            .countDocuments(filter);

        const results = await collection.aggregate([
            {
                $match: filter
            },
            {
                $lookup: {
                    from: "individuoEquipe",
                    localField: "id",
                    foreignField: "idEquipe",
                    as: "membros"
                }
            },
            {
                $addFields: {
                    qnt_individuo: {
                        $size: "$membros"
                    },
                    tipoOrdem: {
                        $indexOfArray: [
                            [...TIPOS_EQUIPE],
                            "$tipo"
                        ]
                    }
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
                                            ordenarPor === "tipo"
                                                ? "$tipo"
                                                : `$${sortColumn}`,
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
                    tipo: 1,
                    qnt_individuo: {
                        $toString: "$qnt_individuo"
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
// CADASTRO DE EQUIPES
// ========================================

router.post("/", async (req, res) => {
    const {
        nome,
        tipo,
        descricao,
        data_fundacao,
        membros,
        coligacoes
    } = req.body ?? {};

    if (
        typeof nome !== "string" ||
        !nome.trim() ||
        typeof tipo !== "string"
    ) {
        return res.status(400).json({
            message: "Missing required fields."
        });
    }

    if (
        !TIPOS_EQUIPE.some(value => value === tipo)
    ) {
        return res.status(400).json({
            message: "Invalid team type."
        });
    }

    if (
        descricao != null &&
        typeof descricao !== "string"
    ) {
        return res.status(400).json({
            message: "Invalid description."
        });
    }

    if (!validOptionalDate(data_fundacao)) {
        return res.status(400).json({
            message: "Invalid foundation date."
        });
    }

    if (
        !Array.isArray(membros) ||
        !Array.isArray(coligacoes)
    ) {
        return res.status(400).json({
            message: "Invalid relationship data."
        });
    }

    for (const m of membros) {
        if (
            !m ||
            !Number.isSafeInteger(m.id) ||
            m.id <= 0 ||
            typeof m.papel !== "string" ||
            !m.papel.trim() ||
            !validOptionalDate(m.data_entrada) ||
            !validOptionalDate(m.data_saida)
        ) {
            return res.status(400).json({
                message: "Invalid member."
            });
        }
    }

    for (const c of coligacoes) {
        if (
            !c ||
            !Number.isSafeInteger(c.id) ||
            c.id <= 0 ||
            !validOptionalDate(c.data_afiliacao) ||
            (
                c.nivel_influencia != null &&
                !TIPOS_INFLUENCIA.some(
                    value => value === c.nivel_influencia
                )
            )
        ) {
            return res.status(400).json({
                message: "Invalid coalition relationship."
            });
        }
    }

    const idsMembros = membros.map(m => m.id);

    const idsColigacoes = coligacoes.map(c => c.id);

    if (
        new Set(idsMembros).size !== idsMembros.length ||
        new Set(idsColigacoes).size !== idsColigacoes.length
    ) {
        return res.status(400).json({
            message: "Duplicate relationships."
        });
    }

    const session = mongoClient.startSession();

    try {
        let idEquipe = 0;

        await session.withTransaction(async () => {

            // Verificar indivíduos existentes.
            const membrosEncontrados = await db
                .collection("individuo")
                .countDocuments(
                    {
                        id: { $in: idsMembros }
                    },
                    { session }
                );

            if (
                membrosEncontrados !== idsMembros.length
            ) {
                throw new Error(
                    "INVALID_MEMBER_REFERENCE"
                );
            }

            // Verificar coligações existentes.
            const coligacoesEncontradas = await db
                .collection("coligacao")
                .countDocuments(
                    {
                        id: { $in: idsColigacoes }
                    },
                    { session }
                );

            if (
                coligacoesEncontradas !==
                idsColigacoes.length
            ) {
                throw new Error(
                    "INVALID_COALITION_REFERENCE"
                );
            }

            idEquipe = await nextId(
                "equipe",
                session
            );

            // Cadastrar equipe.
            await db.collection("equipe").insertOne(
                {
                    id: idEquipe,
                    nome: nome.trim(),
                    tipo,
                    descricao: descricao ?? null,
                    dataFundacao:
                        parseDate(data_fundacao)
                },
                { session }
            );

            // Cadastrar os membros.
            if (membros.length > 0) {
                const firstId = await nextId(
                    "individuoEquipe",
                    session, membros.length
                );

                await db
                    .collection("individuoEquipe")
                    .insertMany(
                        membros.map((m, index) => ({
                            id: firstId + index,
                            idIndividuo: m.id,
                            idEquipe,
                            papel: m.papel.trim(),
                            dataEntrada:
                                parseDate(m.data_entrada),
                            dataSaida:
                                parseDate(m.data_saida)
                        })),
                        { session }
                    );
            }

            // Cadastrar vínculos com coligações.
            if (coligacoes.length > 0) {
                const firstId = await nextId(
                    "equipeColigacao",
                    session, coligacoes.length
                );

                await db
                    .collection("equipeColigacao")
                    .insertMany(
                        coligacoes.map((c, index) => ({
                            id: firstId + index,
                            idEquipe,
                            idColigacao: c.id,
                            dataAfiliacao:
                                parseDate(c.data_afiliacao),
                            nivelInfluencia:
                                c.nivel_influencia ?? null
                        })),
                        { session }
                    );
            }
        });

        return res.status(201).json({
            id: idEquipe,
            message: "Team created."
        });

    } catch (error) {
        console.error(error);

        if (
            error instanceof Error &&
            error.message === "INVALID_MEMBER_REFERENCE"
        ) {
            return res.status(400).json({
                message: "Referenced individual does not exist."
            });
        }

        if (
            error instanceof Error &&
            error.message === "INVALID_COALITION_REFERENCE"
        ) {
            return res.status(400).json({
                message: "Referenced coalition does not exist."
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
// FILTROS DE EQUIPES
// ========================================

router.get("/filtros", (_req, res) => {
    return res.json({
        tipos: [...TIPOS_EQUIPE]
    });
});

// ========================================
// DETALHES DA EQUIPE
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

        const equipe = await db
            .collection("equipe")
            .findOne(
                { id },
                {
                    projection: {
                        _id: 0
                    }
                }
            );

        if (!equipe) {
            return res.status(404).json({
                error: "Not found."
            });
        }

        // Coligações às quais a equipe pertence.
        const coligacoes = await db
            .collection("equipeColigacao")
            .aggregate([
                {
                    $match: {
                        idEquipe: id
                    }
                },
                {
                    $lookup: {
                        from: "coligacao",
                        localField: "idColigacao",
                        foreignField: "id",
                        as: "coligacao"
                    }
                },
                {
                    $unwind: "$coligacao"
                },
                {
                    $project: {
                        _id: 0,
                        id: "$coligacao.id",
                        nome: "$coligacao.nome",

                        data_afiliacao: {
                            $ifNull: [
                                "$dataAfiliacao",
                                null
                            ]
                        },

                        nivel_influencia: {
                            $ifNull: [
                                "$nivelInfluencia",
                                null
                            ]
                        }
                    }
                }
            ]).toArray();

        // Membros da equipe.
        const membros = await db
            .collection("individuoEquipe")
            .aggregate([
                {
                    $match: {
                        idEquipe: id
                    }
                },
                {
                    $lookup: {
                        from: "individuo",
                        localField: "idIndividuo",
                        foreignField: "id",
                        as: "individuo"
                    }
                },
                {
                    $unwind: "$individuo"
                },
                {
                    $lookup: {
                        from: "codinome",

                        let: {
                            individuoId: "$idIndividuo"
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

                        as: "codinomes"
                    }
                },
                {
                    $project: {
                        _id: 0,
                        id: "$individuo.id",
                        papel: 1,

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
                        },

                        nome: "$individuo.nome",
                        realidade: "$individuo.realidade",
                        nivel_ameaca:
                            "$individuo.nivelAmeaca",
                        status: "$individuo.status",

                        url_imagem: {
                            $ifNull: [
                                "$individuo.urlImagem",
                                null
                            ]
                        },

                        codinome: {
                            $ifNull: [
                                {
                                    $arrayElemAt: [
                                        "$codinomes.codinome",
                                        0
                                    ]
                                },
                                null
                            ]
                        }
                    }
                },
                {
                    $sort: { nome: 1 }
                }
            ]).toArray();

        return res.json({
            equipe: {
                id: equipe.id,
                nome: equipe.nome,
                tipo: equipe.tipo,
                descricao: equipe.descricao ?? null,
                data_fundacao:
                    equipe.dataFundacao ?? null
            },
            coligacoes,
            membros
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

export default router;
