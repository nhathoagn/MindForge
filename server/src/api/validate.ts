// validate.ts — zod parse helper dùng chung cho các REST controller.
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

export function parseOr400<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const res = schema.safeParse(data);
  if (!res.success) {
    throw new BadRequestException(
      res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
  }
  return res.data;
}
