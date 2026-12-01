import { escapeRegex } from "../utils.js";
import { nextId } from "../mongoUtils.js";

import { Router } from "express";
import {
    type Document,
    type Sort
} from "mongodb";

import { getString, isValidDate } from "../utils.js";
import { db, mongoClient } from "../db.js";

const router = Router();





// LISTAGEM DE COLIGAÇÕES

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

        const sortColumns: Record<string, string> = {
            fundacao: "dataFundacao",
            nome: "nome",
            qnt_equipe: "qnt_equipe"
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

        const direction: 1 | -1 =
            direcao === "ASC" ? 1 : -1;

        const sort: Sort = {
            ...(ordenarPor === "fundacao"
                ? { fundacaoNula: 1 as const }
                : {}),
            [sortColumns[ordenarPor]!]: direction,
            id: 1
        };

        const collection = db.collection("coligacao");

        const total = await collection
            .countDocuments(filter);

        const results = await collection.aggregate([
            { $match: filter },
            {
                $lookup: {
                    from: "equipeColigacao",
                    localField: "id",
                    foreignField: "idColigacao",
                    as: "equipes"
                }
            },
            {
                $addFields: {
                    qnt_equipe: {
                        $size: "$equipes"
                    },
                    fundacaoNula: {
                        $cond: [
                            {
                                $eq: [
                                    {
                                        $ifNull: [
                                            "$dataFundacao",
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
            { $sort: sort },
            { $skip: offset },
            { $limit: limit + 1 },
            {
                $project: {
                    _id: 0,
                    id: 1,
                    nome: 1,
                    qnt_equipe: {
                        $toString: "$qnt_equipe"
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

// CADASTRO DE COLIGAÇÃO

router.post("/", async (req, res) => {
    const {
        nome,
        ideologia,
        data_fundacao,
        equipes
    } = req.body ?? {};

    if (typeof nome !== "string" || !nome.trim()) {
        return res.status(400).json({
            message: "Missing required fields."
        });
    }

    if (
        !Array.isArray(equipes) ||
        equipes.some(e =>
            !e ||
            !Number.isSafeInteger(e.id) ||
            e.id <= 0
        )
    ) {
        return res.status(400).json({
            message: "Invalid relationship data."
        });
    }

    if (
        new Set(equipes.map(e => e.id)).size !==
        equipes.length
    ) {
        return res.status(400).json({
            message: "Duplicate teams."
        });
    }

    if (
        ideologia != null &&
        typeof ideologia !== "string"
    ) {
        return res.status(400).json({
            message: "Invalid ideology."
        });
    }

    if (
        data_fundacao != null &&
        data_fundacao !== "" &&
        (
            typeof data_fundacao !== "string" ||
            !isValidDate(data_fundacao)
        )
    ) {
        return res.status(400).json({
            message: "Invalid foundation date."
        });
    }

    for (const e of equipes) {
        if (
            e.data_afiliacao != null &&
            e.data_afiliacao !== "" &&
            (
                typeof e.data_afiliacao !== "string" ||
                !isValidDate(e.data_afiliacao)
            )
        ) {
            return res.status(400).json({
                message: "Invalid affiliation date."
            });
        }

        if (
            e.nivel_influencia != null &&
            !["Baixo", "Médio", "Alto"].includes(
                e.nivel_influencia
            )
        ) {
            return res.status(400).json({
                message: "Invalid influence level."
            });
        }
    }

    const session = mongoClient.startSession();

    try {
        let idColigacao = 0;

        await session.withTransaction(async () => {
            const idsEquipes = equipes.map(e => e.id);

            const count = await db
                .collection("equipe")
                .countDocuments(
                    { id: { $in: idsEquipes } },
                    { session }
                );

            if (count !== idsEquipes.length) {
                throw new Error("INVALID_TEAM_REFERENCE");
            }

            idColigacao = await nextId(
                "coligacao",
                session
            );

            await db.collection("coligacao").insertOne(
                {
                    id: idColigacao,
                    nome: nome.trim(),
                    ideologia: ideologia ?? null,
                    dataFundacao: data_fundacao
                        ? new Date(data_fundacao)
                        : null
                },
                { session }
            );

            if (equipes.length > 0) {
                const firstId = await nextId(
                    "equipeColigacao",
                    session, equipes.length
                );

                const relationships = equipes.map(
                    (e, index) => ({
                        id: firstId + index,
                        idEquipe: e.id,
                        idColigacao,
                        dataAfiliacao: e.data_afiliacao
                            ? new Date(e.data_afiliacao)
                            : null,
                        nivelInfluencia:
                            e.nivel_influencia ?? null
                    })
                );

                await db
                    .collection("equipeColigacao")
                    .insertMany(
                        relationships,
                        { session }
                    );
            }
        });

        return res.status(201).json({
            id: idColigacao,
            message: "Coalition created."
        });

    } catch (error) {
        console.error(error);

        if (
            error instanceof Error &&
            error.message === "INVALID_TEAM_REFERENCE"
        ) {
            return res.status(400).json({
                message: "Referenced team does not exist."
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

// DETALHES DA COLIGAÇÃO

router.get("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isSafeInteger(id) || id <= 0) {
            return res.status(400).json({
                message: "Invalid ID."
            });
        }

        const coligacao = await db
            .collection("coligacao")
            .findOne(
                { id },
                { projection: { _id: 0 } }
            );

        if (!coligacao) {
            return res.status(404).json({
                error: "Not found."
            });
        }

        const equipes = await db
            .collection("equipeColigacao")
            .aggregate([
                {
                    $match: { idColigacao: id }
                },
                {
                    $lookup: {
                        from: "equipe",
                        localField: "idEquipe",
                        foreignField: "id",
                        as: "equipe"
                    }
                },
                { $unwind: "$equipe" },
                {
                    $project: {
                        _id: 0,
                        id: "$equipe.id",
                        nome: "$equipe.nome",
                        tipo: "$equipe.tipo",
                        data_afiliacao: "$dataAfiliacao",
                        nivel_influencia: "$nivelInfluencia"
                    }
                }
            ]).toArray();

        const guerras = await db
            .collection("declaraGuerra")
            .aggregate([
                {
                    $match: {
                        $or: [
                            { idColigacao1: id },
                            { idColigacao2: id }
                        ]
                    }
                },
                {
                    $lookup: {
                        from: "guerra",
                        localField: "id",
                        foreignField: "idDeclaracao",
                        as: "guerra"
                    }
                },
                { $unwind: "$guerra" },
                {
                    $addFields: {
                        idInimiga: {
                            $cond: [
                                {
                                    $eq: [
                                        "$idColigacao1",
                                        id
                                    ]
                                },
                                "$idColigacao2",
                                "$idColigacao1"
                            ]
                        }
                    }
                },
                {
                    $lookup: {
                        from: "coligacao",
                        localField: "idInimiga",
                        foreignField: "id",
                        as: "inimiga"
                    }
                },
                { $unwind: "$inimiga" },
                {
                    $project: {
                        _id: 0,
                        nome: "$guerra.nome",
                        id_evento_correspondente:
                            "$guerra.idEventoCorrespondente",
                        motivo: 1,
                        coligacao_inimiga: "$inimiga.nome"
                    }
                }
            ]).toArray();

        return res.json({
            coligacao: {
                id: coligacao.id,
                nome: coligacao.nome,
                ideologia: coligacao.ideologia,
                data_fundacao: coligacao.dataFundacao
            },
            equipes,
            guerras
        });

    } catch (error) {
        console.error("Error:", error);

        return res.status(500).json({
            message: "Unable to query."
        });
    }
});

export default router;
