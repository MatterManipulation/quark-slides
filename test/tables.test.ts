// Table styling in one step, range operations, borderless plain tables, shared-edge answers,
// and drawn table heights / overflow reporting.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Tools } from "../src/service.js";
import { layoutId, readAll, slides } from "./support.js";

it.effect(
  "a new plain table has no grid; styleTable styles header, body, banding and rules in one step; ranges and shared-edge answers work",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Tables" });
      const blank = layoutId(made.layouts, "Blank");

      // Create a 4x3 table on a Blank slide and inspect its initial borders (no grid!).
      const created = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: yield* readAll(quark, made.deck),
        operations: [
          { op: "addSlide", layoutId: blank, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: {
              kind: "table",
              rows: 4,
              columns: 3,
              values: [
                ["Metric", "2025", "2026"],
                ["Revenue", "10", "14"],
                ["Margin", "42%", "48%"],
                ["Users", "1.2k", "2.9k"],
              ],
            },
            box: { left: 48, top: 80, width: 864 },
            ref: "t",
          },
          {
            op: "readTableCellFormat",
            shape: { ref: "t" },
            cell: { row: 1, column: 1 },
            ref: "f0",
          },
        ],
      });
      const slide = created.results?.s as string;
      const table = created.results?.t as { id: string; slide: string };
      const initialFmt = created.results?.f0 as {
        borders: Record<string, { visible: boolean }>;
      };
      for (const side of ["left", "right", "top", "bottom"]) {
        expect(initialFmt.borders[side]?.visible).toBe(false);
      }

      // Style whole table in ONE step with header, body, banded fills/colours and horizontal rules.
      const styled = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: yield* readAll(quark, made.deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          { op: "getShape", container: { ref: "s" }, key: { id: table.id }, ref: "t" },
          {
            op: "styleTable",
            shape: { ref: "t" },
            style: {
              headerFill: "#102030",
              headerColor: "#FFFFFF",
              headerBold: true,
              bodyFill: "#FFFFFF",
              bodyColor: "#111111",
              bandedFill: "#F2F5F8",
              bandedColor: "#222222",
              rules: "horizontal",
              ruleColor: "#CBD5E1",
              ruleWidth: 0.75,
            },
          },
          { op: "readFill", shape: { ref: "t" }, cell: { row: 0, column: 0 }, ref: "fill0" },
          { op: "readFill", shape: { ref: "t" }, cell: { row: 1, column: 0 }, ref: "fill1" },
          { op: "readFill", shape: { ref: "t" }, cell: { row: 2, column: 0 }, ref: "fill2" },
          { op: "readFill", shape: { ref: "t" }, cell: { row: 3, column: 0 }, ref: "fill3" },
          { op: "readFont", shape: { ref: "t" }, cell: { row: 0, column: 0 }, ref: "font0" },
          { op: "readFont", shape: { ref: "t" }, cell: { row: 1, column: 0 }, ref: "font1" },
          { op: "readFont", shape: { ref: "t" }, cell: { row: 2, column: 0 }, ref: "font2" },
          {
            op: "readTableCellFormat",
            shape: { ref: "t" },
            cell: { row: 1, column: 1 },
            ref: "f1",
          },
        ],
      });
      expect(styled.results?.fill0).toMatchObject({ type: "solid", foregroundColor: "#102030" });
      expect(styled.results?.fill1).toMatchObject({ type: "solid", foregroundColor: "#FFFFFF" });
      expect(styled.results?.fill2).toMatchObject({ type: "solid", foregroundColor: "#F2F5F8" });
      expect(styled.results?.fill3).toMatchObject({ type: "solid", foregroundColor: "#FFFFFF" });
      expect(styled.results?.font0).toMatchObject({ color: "#FFFFFF", bold: true });
      expect(styled.results?.font1).toMatchObject({ color: "#111111" });
      expect(styled.results?.font2).toMatchObject({ color: "#222222" });
      const fmt1 = styled.results?.f1 as {
        borders: Record<string, { visible: boolean; color: string | null; weight: number | null }>;
      };
      expect(fmt1.borders.top).toMatchObject({ visible: true, color: "#CBD5E1", weight: 0.75 });
      expect(fmt1.borders.bottom).toMatchObject({ visible: true, color: "#CBD5E1", weight: 0.75 });
      expect(fmt1.borders.left?.visible).toBe(false);
      expect(fmt1.borders.right?.visible).toBe(false);

      // Range writes (column alignment, block fill, all padding, all anchor) & shared-edge answer!
      const ranged = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: yield* readAll(quark, made.deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          { op: "getShape", container: { ref: "s" }, key: { id: table.id }, ref: "t" },
          {
            op: "setParagraph",
            shape: { ref: "t" },
            cell: { column: 1, columnCount: 2 },
            paragraph: { alignment: "r" },
          },
          {
            op: "setTableCellMargins",
            shape: { ref: "t" },
            cell: { all: true },
            margins: { left: 10, right: 10, top: 6, bottom: 6 },
          },
          { op: "setTableCellAnchor", shape: { ref: "t" }, cell: { all: true }, anchor: "ctr" },
          {
            op: "setFill",
            shape: { ref: "t" },
            cell: { row: 1, column: 1, rowCount: 2, columnCount: 2 },
            fill: { kind: "solid", color: "#FEF3C7" },
          },
          {
            op: "setTableCellBorder",
            shape: { ref: "t" },
            cell: { row: 0 },
            side: "bottom",
            line: { color: "#102030", weight: 2 },
            ref: "hdrRule",
          },
          {
            op: "setTableCellBorder",
            shape: { ref: "t" },
            cell: { row: 0, column: 0 },
            side: "top",
            line: { visible: false },
            ref: "outerTop",
          },
          { op: "readParagraph", shape: { ref: "t" }, cell: { row: 3, column: 2 }, ref: "p32" },
          { op: "readTableCell", shape: { ref: "t" }, row: 2, column: 0, ref: "c20" },
          {
            op: "readTableCellFormat",
            shape: { ref: "t" },
            cell: { row: 1, column: 2 },
            ref: "f12",
          },
          { op: "readFill", shape: { ref: "t" }, cell: { row: 2, column: 2 }, ref: "fill22" },
        ],
      });
      // Shared edge answer explicitly names both row 0 bottom and row 1 top!
      expect(ranged.results?.hdrRule).toBe("row 0 bottom / row 1 top (cols 0-2)");
      expect(ranged.results?.outerTop).toBe("row 0 top (col 0)");
      expect(ranged.results?.p32).toMatchObject({ alignment: "r" });
      expect(ranged.results?.c20).toMatchObject({ anchor: "ctr", anchorCenter: false });
      expect(ranged.results?.fill22).toMatchObject({ type: "solid", foregroundColor: "#FEF3C7" });
      expect(ranged.results?.f12).toMatchObject({
        margins: { left: 10, right: 10, top: 6, bottom: 6 },
        borders: { top: { visible: true, color: "#102030", weight: 2 } },
      });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "readTable reports drawnRowHeights and drawnHeight, and read flags a table that overflows the slide",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "TableFit" });
      const blank = layoutId(made.layouts, "Blank");
      const longText = "Long cell text that wraps across many lines in a narrow column. ".repeat(5);

      const done = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: yield* readAll(quark, made.deck),
        operations: [
          { op: "addSlide", layoutId: blank, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: {
              kind: "table",
              rows: 3,
              columns: 2,
              values: [
                ["Col A", "Col B"],
                [longText, "B1"],
                [longText, "B2"],
              ],
            },
            box: { left: 48, top: 380, width: 300, height: 90 },
            ref: "t",
          },
          { op: "readTable", shape: { ref: "t" }, ref: "tbl" },
        ],
      });
      const slide = done.results?.s as string;
      const tbl = done.results?.tbl as {
        rowHeights: number[];
        drawnRowHeights?: number[];
        drawnHeight?: number;
      };
      expect(tbl.drawnRowHeights).toHaveLength(3);
      expect(tbl.drawnHeight).toBeGreaterThan(160);
      expect(tbl.drawnRowHeights?.[1]).toBeGreaterThan(tbl.rowHeights[1] ?? 0);

      // Because top (380) + drawnHeight (>160) > slideHeight (540), read reports drawn height & overflows!
      const read = yield* quark.agent.call(Tools.read, { deck: made.deck, slide });
      expect(read.things[0]?.overflows).toMatch(/^height: [\d.]+ pt off the slide$/);
      expect(read.things[0]?.box[3]).toBeGreaterThan(160);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
