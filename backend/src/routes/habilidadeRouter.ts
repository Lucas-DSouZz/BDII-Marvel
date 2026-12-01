import { escapeRegex, validRelationships } from "../utils.js";
import { validateReferences, insertRelationships } from "../mongoUtils.js";
import { nextId } from "../mongoUtils.js";

import { Router } from "express";

import {
    type Document,
    type Sort
} from "mongodb";

import { getString } from "../utils.js";
import { db, mongoClient } from "../db.js";

const router = Router();












// ========================================
// LISTAGEM DE HABILIDADES
// ========================================

router.get("/", async (req, res) => {
    try {
        const direcao =
            getString(req.query.direcao) ?? "ASC";

        const ordenarPor =
            getString(req.query.ordenarPor) ?? "nome";

        const q = getString(req.query.q);

        const sortColumns: Record<string, string> = {
            nome: "nome",
            origem: "origem",
            qnt_individuo: "qnt_individuo"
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

        const filter: Document = {};

        if (q) {
            filter.nome = {
                $regex: escapeRegex(q),
                $options: "i"
            };
        }

        const sortColumn = sortColumns[ordenarPor]!;

        const direction: 1 | -1 =
            direcao === "ASC" ? 1 : -1;

        const sort: Sort = {
            campoNulo: 1,
            [sortColumn]: direction,
            id: 1
        };

        const collection = db.collection("habilidade");

        const total = await collection
            .countDocuments(filter);

        const results = await collection.aggregate([
            {
                $match: filter
            },
            {
                $lookup: {
                    from: "individuoHabilidade",
                    localField: "id",
                    foreignField: "idHabilidade",
                    as: "individuos"
                }
            },
            {
                $addFields: {
                    qnt_individuo: {
                        $size: "$individuos"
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
                    origem: 1,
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
        console.error("Error: ", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

// ========================================
// CADASTRO DE HABILIDADES
// ========================================

router.post("/", async (req, res) => {
    const {
        nome,
        origem,
        descricao,
        equipamentos,
        dependentes,
        requisitos,
        usuarios
    } = req.body ?? {};

    if (
        typeof nome !== "string" ||
        !nome.trim() ||
        typeof origem !== "string" ||
        !origem.trim()
    ) {
        return res.status(400).json({
            message: "Missing required fields."
        });
    }

    if (typeof descricao !== "string") {
        return res.status(400).json({
            message: "Invalid description."
        });
    }

    if (
        !validRelationships(equipamentos) ||
        !validRelationships(dependentes) ||
        !validRelationships(requisitos) ||
        !validRelationships(usuarios)
    ) {
        return res.status(400).json({
            message: "Invalid relationship data."
        });
    }

    const session = mongoClient.startSession();

    try {
        let idHab = 0;

        await session.withTransaction(async () => {

            // Validar equipamentos existentes.
            await validateReferences(
                "equipamento",
                equipamentos.map(e => e.id),
                session
            );

            // Validar habilidades existentes.
            await validateReferences(
                "habilidade",
                [
                    ...dependentes.map(d => d.id),
                    ...requisitos.map(r => r.id)
                ],
                session
            );

            // Validar indivíduos existentes.
            await validateReferences(
                "individuo",
                usuarios.map(u => u.id),
                session
            );

            // Gerar ID da nova habilidade.
            idHab = await nextId(
                "habilidade",
                session
            );

            // Inserir a habilidade.
            await db.collection("habilidade").insertOne(
                {
                    id: idHab,
                    nome: nome.trim(),
                    origem: origem.trim(),
                    descricao: descricao.trim()
                },
                { session }
            );

            // Equipamentos dos quais a habilidade depende.
            await insertRelationships(
                "dependenciaEquipamento",
                equipamentos.map(e => ({
                    idHabilidade: idHab,
                    idEquipamento: e.id
                })),
                session
            );

            // Habilidades dependentes e requisitos.
            await insertRelationships(
                "dependenciaHabilidade",
                [
                    ...dependentes.map(d => ({
                        idHabDependente: d.id,
                        idHabRequisito: idHab
                    })),

                    ...requisitos.map(r => ({
                        idHabDependente: idHab,
                        idHabRequisito: r.id
                    }))
                ],
                session
            );

            // Indivíduos que possuem a habilidade.
            await insertRelationships(
                "individuoHabilidade",
                usuarios.map(u => ({
                    idIndividuo: u.id,
                    idHabilidade: idHab
                })),
                session
            );
        });

        return res.status(201).json({
            id: idHab,
            message: "Team created."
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
// DETALHES DA HABILIDADE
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

        const habilidade = await db
            .collection("habilidade")
            .findOne(
                { id },
                {
                    projection: {
                        _id: 0,
                        id: 1,
                        nome: 1,
                        origem: 1,
                        descricao: 1
                    }
                }
            );

        if (!habilidade) {
            return res.status(404).json({
                error: "Not found"
            });
        }

        // Equipamentos necessários.
        const equips = await db
            .collection("dependenciaEquipamento")
            .aggregate([
                {
                    $match: {
                        idHabilidade: id
                    }
                },
                {
                    $lookup: {
                        from: "equipamento",
                        localField: "idEquipamento",
                        foreignField: "id",
                        as: "equipamento"
                    }
                },
                {
                    $unwind: "$equipamento"
                },
                {
                    $project: {
                        _id: 0,
                        id: "$equipamento.id",
                        nome: "$equipamento.nome",
                        tipo: {
                            $ifNull: [
                                "$equipamento.tipo",
                                null
                            ]
                        },
                        url_imagem: {
                            $ifNull: [
                                "$equipamento.urlImagem",
                                null
                            ]
                        }
                    }
                },
                {
                    $sort: { nome: 1 }
                }
            ]).toArray();

        // Habilidades que dependem desta.
        const habs_dependentes = await db
            .collection("dependenciaHabilidade")
            .aggregate([
                {
                    $match: {
                        idHabRequisito: id
                    }
                },
                {
                    $lookup: {
                        from: "habilidade",
                        localField: "idHabDependente",
                        foreignField: "id",
                        as: "habilidade"
                    }
                },
                {
                    $unwind: "$habilidade"
                },
                {
                    $project: {
                        _id: 0,
                        id: "$habilidade.id",
                        nome: "$habilidade.nome",
                        origem: "$habilidade.origem"
                    }
                },
                {
                    $sort: { nome: 1 }
                }
            ]).toArray();

        // Habilidades necessárias para esta.
        const habs_requisitos = await db
            .collection("dependenciaHabilidade")
            .aggregate([
                {
                    $match: {
                        idHabDependente: id
                    }
                },
                {
                    $lookup: {
                        from: "habilidade",
                        localField: "idHabRequisito",
                        foreignField: "id",
                        as: "habilidade"
                    }
                },
                {
                    $unwind: "$habilidade"
                },
                {
                    $project: {
                        _id: 0,
                        id: "$habilidade.id",
                        nome: "$habilidade.nome",
                        origem: "$habilidade.origem"
                    }
                },
                {
                    $sort: { nome: 1 }
                }
            ]).toArray();

        // Indivíduos que possuem esta habilidade.
        const usuarios = await db
            .collection("individuoHabilidade")
            .aggregate([
                {
                    $match: {
                        idHabilidade: id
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
                        nome: "$individuo.nome",
                        realidade: "$individuo.realidade",
                        nivel_ameaca:
                            "$individuo.nivelAmeaca",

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
            habilidade: {
                id: habilidade.id,
                nome: habilidade.nome,
                origem: habilidade.origem,
                descricao: habilidade.descricao ?? null
            },
            equips,
            habs_dependentes,
            habs_requisitos,
            usuarios
        });

    } catch (error) {
        console.error("Error: ", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

export default router;
