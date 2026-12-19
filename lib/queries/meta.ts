import { cache } from "react";
import { prisma } from "@/lib/db";

export const getStagesLite = cache(async () => {
  return prisma.stage.findMany({ orderBy: { sequence: "asc" }, select: { id: true, name: true } });
});

export const getSalespeople = cache(async () => {
  return prisma.user.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, email: true } });
});

export const getSavedFilters = cache(async (userId: string) => {
  return prisma.savedFilter.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, domain: true },
  });
});

export const getTagsLite = cache(async () => {
  return prisma.tag.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, color: true } });
});
