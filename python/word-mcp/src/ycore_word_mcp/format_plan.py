"""Audit several independent formatting rules with a single scan of the live document."""
import math
from uuid import uuid4

from .errors import WordError
from .layout import digest

FONT = {"font_east_asia": "NameFarEast", "font_latin": "NameAscii", "font_size": "Size",
        "bold": "Bold", "character_spacing_pt": "Spacing"}
PARAGRAPH = {"alignment": "Alignment", "line_rule": "LineSpacingRule", "line_pt": "LineSpacing",
             "before_pt": "SpaceBefore", "after_pt": "SpaceAfter", "first_line_pt": "FirstLineIndent",
             "page_break_before": "PageBreakBefore", "keep_with_next": "KeepWithNext"}
PAGE = {"width_mm": "PageWidth", "height_mm": "PageHeight", "top_mm": "TopMargin",
        "bottom_mm": "BottomMargin", "left_mm": "LeftMargin", "right_mm": "RightMargin",
        "gutter_mm": "Gutter", "header_mm": "HeaderDistance", "footer_mm": "FooterDistance",
        "section_start": "SectionStart", "different_odd_even": "OddAndEvenPagesHeaderFooter"}
ENUM = {"alignment": {"left": 0, "center": 1, "right": 2, "justify": 3},
        "line_rule": {"single": 0, "one_and_half": 1, "double": 2, "at_least": 3, "exactly": 4, "multiple": 5},
        "section_start": {"continuous": 0, "new_column": 1, "new_page": 2, "even_page": 3, "odd_page": 4}}
BOOL = {"bold", "page_break_before", "keep_with_next", "different_odd_even"}
MANUAL_WHEN_TRACKING = {"page_break_before", "keep_with_next"}
BOUNDS = {"font_size": (1, 1638), "line_pt": (1, 1584), "first_line_pt": (-1584, 1584),
          "character_spacing_pt": (-10, 100), "before_pt": (0, 1584), "after_pt": (0, 1584)}


def normalize_properties(properties, page=False):
    allowed = set(PAGE) if page else set(FONT) | set(PARAGRAPH)
    if not isinstance(properties, dict) or not properties or properties.keys() - allowed:
        raise WordError("INVALID_ARGUMENT", "排版规则含无效属性。")
    normalized = {}
    for key, value in properties.items():
        if key in ENUM and isinstance(value, str) and value in ENUM[key]:
            normalized[key] = ENUM[key][value]
        elif key in BOOL and isinstance(value, bool):
            normalized[key] = -1 if value else 0
        elif key in {"font_east_asia", "font_latin"} and isinstance(value, str) and 0 < len(value.strip()) <= 100:
            normalized[key] = value.strip()
        elif key in BOUNDS or key.endswith("_mm"):
            lo, hi = BOUNDS.get(key, (1, 558) if key in {"width_mm", "height_mm"} else (0, 300))
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or not lo <= value <= hi:
                raise WordError("INVALID_ARGUMENT", key + " 超出范围。")
            normalized[key] = value * 72 / 25.4 if key.endswith("_mm") else value
        else:
            raise WordError("INVALID_ARGUMENT", key + " 的值无效。")
    if "line_pt" in normalized and normalized.get("line_rule") not in {3, 4, 5}:
        raise WordError("INVALID_ARGUMENT", "指定行距点数时需选择固定、最小值或多倍行距。")
    return normalized


def from_com(key, value):
    if key in ENUM:
        return next((name for name, code in ENUM[key].items() if code == value), value)
    if key in BOOL:
        return {-1: True, 0: False}.get(value, value)
    if key.endswith("_mm"):
        return round(float(value) * 25.4 / 72, 2)
    return value


def matches(actual, target):
    if isinstance(actual, (int, float)) and isinstance(target, (int, float)):
        return abs(actual - target) <= 0.06
    return actual == target


def properties_of(keys, font=None, paragraph=None, page=None):
    result = {}
    for key in keys:
        if page is not None:
            result[key] = getattr(page, PAGE[key])
        elif key in FONT:
            result[key] = getattr(font, FONT[key])
        else:
            result[key] = getattr(paragraph, PARAGRAPH[key])
    return result


def apply_properties(target, values, mapping):
    # Word changes the rule when setting a point value. Set the value before its rule.
    for key in sorted(values, key=lambda item: item == "line_rule"):
        if key in mapping:
            setattr(target, mapping[key], values[key])


class FormatPlanTools:
    def format_plan_scan(self, doc, rules, page_rules, track_changes, preview):
        changes, snapshots, differences = [], [], []
        reports = [{"label": rule["label"], "checked_count": 0, "change_count": 0, "manual_count": 0,
                    "differences": []} for rule in [*rules, *page_rules]]

        def inspect(report, identity, actual, expected, fixed, text=None):
            index = report["checked_count"]
            report["checked_count"] = index + 1
            snapshots.append([report["label"], identity, expected, actual, text])
            diff = {key: value for key, value in expected.items() if not matches(actual[key], value)}
            if not diff:
                return
            writable = {key: value for key, value in diff.items() if key not in fixed}
            manual = diff.keys() & fixed
            if writable:
                report["change_count"] += 1
                # Keep the requested spacing rule with the value, even if only its value differs.
                if "line_pt" in writable and "line_rule" in expected:
                    writable["line_rule"] = expected["line_rule"]
                changes.append((identity, writable))
            if manual:
                report["manual_count"] += 1
            if preview:
                difference = {**identity,
                    "actual": {key: from_com(key, actual[key]) for key in diff},
                    "expected": {key: from_com(key, value) for key, value in diff.items()},
                    "manual_properties": sorted(manual)}
                differences.append({"group": report["label"], **difference})
                if len(report["differences"]) < 4:
                    report["differences"].append(difference)

        if rules:
            for index, para in enumerate(doc.Content.Paragraphs, 1):
                candidates = [(i, rule) for i, rule in enumerate(rules) if rule["start"] <= index <= rule["end"]
                              and (rule["indices"] is None or index in rule["indices"])]
                if not candidates:
                    continue
                rng = para.Range
                if bool(rng.Information(12)):
                    continue
                text = str(rng.Text or "")
                if not text.strip():
                    continue
                outline = int(para.OutlineLevel) if any(rule["outline"] for _, rule in candidates) else None
                style = str(rng.Style.NameLocal) if any(rule["style"] for _, rule in candidates) else None
                selected = [(i, rule) for i, rule in candidates if
                            (not rule["outline"] or rule["outline"] == outline) and
                            (not rule["style"] or rule["style"] == style)]
                if not selected:
                    continue
                applied = {}
                keys = {key for _, rule in selected for key in rule["properties"]}
                actual = properties_of(keys, rng.Font if keys & FONT.keys() else None,
                                       para.Format if keys & PARAGRAPH.keys() else None)
                for i, rule in selected:
                    if any(key in applied and applied[key] != value for key, value in rule["properties"].items()):
                        raise WordError("INVALID_ARGUMENT", f"第 {index} 段匹配了相互冲突的规则。请将组按范围分开。")
                    applied.update(rule["properties"])
                    inspect(reports[i], {"paragraph": index}, {key: actual[key] for key in rule["properties"]},
                            rule["properties"], MANUAL_WHEN_TRACKING if track_changes else set(), digest(text))
        for index in range(1, int(doc.Sections.Count) + 1):
            selections = [(i, rule) for i, rule in enumerate(page_rules) if rule["section"] in (None, index)]
            if not selections:
                continue
            setup = doc.Sections.Item(index).PageSetup
            applied = {}
            for i, rule in selections:
                expected = rule["properties"]
                if any(key in applied and applied[key] != value for key, value in expected.items()):
                    raise WordError("INVALID_ARGUMENT", f"第 {index} 节匹配了相互冲突的页面规则。")
                applied.update(expected)
                actual = properties_of(expected, page=setup)
                inspect(reports[len(rules)+i], {"section": index}, actual, expected, set(PAGE) if track_changes else set())
            if not track_changes:
                dimensions = properties_of({"width_mm", "height_mm", "left_mm", "right_mm", "top_mm", "bottom_mm", "gutter_mm"}, page=setup)
                dimensions.update(applied)
                if (dimensions["left_mm"] + dimensions["right_mm"] + dimensions["gutter_mm"] >= dimensions["width_mm"]
                    or dimensions["top_mm"] + dimensions["bottom_mm"] >= dimensions["height_mm"]):
                    raise WordError("INVALID_ARGUMENT", f"第 {index} 节的页边距与装订线没有为正文留下空间。")
        fingerprint = digest(snapshots)
        # Several compatible rules may target the same paragraph or section.
        combined = {}
        for identity, properties in changes:
            key = next(iter(identity.items()))
            combined.setdefault(key, {}).update(properties)
        return reports, fingerprint, combined, differences

    def audit_format(self, document_id, groups, page_groups, track_changes=True):
        rules = [{"label": group["label"], "start": group.get("start", 1), "end": group.get("end", 2**31),
                  "style": group.get("style"), "outline": group.get("outline_level"),
                  "indices": set(group["paragraph_indices"]) if "paragraph_indices" in group else None,
                  "properties": normalize_properties(group["properties"])} for group in groups]
        page_rules = [{"label": group["label"], "section": group.get("section"),
                       "properties": normalize_properties(group["properties"], page=True)} for group in page_groups]
        if not rules and not page_rules:
            raise WordError("INVALID_ARGUMENT", "请提供至少一组排版规则。")
        if any(rule["start"] > rule["end"] for rule in rules):
            raise WordError("INVALID_ARGUMENT", "段落范围起点必须小于或等于终点。")
        doc = self.document(document_id)
        reports, fingerprint, changes, differences = self.format_plan_scan(doc, rules, page_rules, track_changes, True)
        audit_ref = "plan_" + uuid4().hex
        plan_ref = audit_ref if changes else None
        result = {"ok": True, "audit_ref": audit_ref, "plan_ref": plan_ref, "groups": reports, "change_count": len(changes),
                  "checked_count": sum(report["checked_count"] for report in reports),
                  "manual_count": sum(report["manual_count"] for report in reports)}
        if len(self.format_plans) >= 16:
            self.format_plans.pop(next(iter(self.format_plans)))
        self.format_plans[audit_ref] = (document_id, track_changes, rules, page_rules, fingerprint, result, differences)
        return result

    def get_format_plan(self, document_id, plan_ref):
        plan = self.format_plans.get(plan_ref)
        if not plan or plan[0] != document_id:
            raise WordError("STALE_TARGET", "排版计划已失效，请重新审查。")
        return plan

    def inspect_format_plan(self, document_id, plan_ref):
        # Approval displays exactly the original diff. Freshness is checked under the write mutex.
        return self.get_format_plan(document_id, plan_ref)[-2]

    def read_format_differences(self, document_id, audit_ref, offset=0, limit=30, manual_only=False):
        differences = self.get_format_plan(document_id, audit_ref)[-1]
        if manual_only:
            differences = [entry for entry in differences if entry["manual_properties"]]
        end = min(offset+limit, len(differences))
        return {"ok": True, "total": len(differences), "differences": differences[offset:end],
                "next_offset": end if end < len(differences) else None}

    def read_format_map(self, document_id, offset=0, limit=80, snapshot_key=None, refresh_snapshot=False):
        key = (document_id, snapshot_key)
        cache = getattr(self, "format_map_pages", None)
        if cache is None:
            self.format_map_pages = cache = {}
        snapshot = cache.get(key) if snapshot_key and not refresh_snapshot else None
        if snapshot is None:
            snapshot = self.format_map_snapshot(document_id)
            if snapshot_key:
                if key not in cache and len(cache) >= 4:
                    cache.pop(next(iter(cache)))
                cache[key] = snapshot
        end = offset + limit
        groups, anchors = snapshot["groups"], snapshot["anchors"]
        return {**snapshot, "groups": groups[offset:end], "anchors": anchors[offset:end],
                "next_offset": end if end < max(len(groups), len(anchors)) else None}

    def format_map_snapshot(self, document_id):
        doc = self.document(document_id)
        groups, anchors = [], []
        count = 0
        for index, para in enumerate(doc.Content.Paragraphs, 1):
            count = index
            rng = para.Range
            text = str(rng.Text or "").strip()
            if not text:
                continue
            outline = int(para.OutlineLevel)
            style = str(rng.Style.NameLocal)
            in_table = bool(rng.Information(12))
            kind = (outline, style, in_table)
            if groups and groups[-1]["key"] == kind and groups[-1]["end"] == index-1:
                groups[-1]["end"] = index
            else:
                groups.append({"key":kind, "start":index, "end":index, "preview":text[:100]})
            if outline < 10 or len(text) < 70:
                anchors.append({"paragraph":index, "outline_level":outline, "preview":text[:100]})
        pages = []
        for index in range(1, int(doc.Sections.Count)+1):
            section = doc.Sections.Item(index)
            state = self.section_state(section)
            pages.append({"section":index,"starts_at":state["start"],"ends_at":state["end"],
                          "different_first_page":state["different_first_page"],
                          "different_odd_even":state["different_odd_even"]})
        return {"ok":True,"paragraph_count":count, "sections":pages,
                "groups":[{"start":g["start"],"end":g["end"],"outline_level":g["key"][0],
                           "style":g["key"][1],"in_table":g["key"][2],"preview":g["preview"]}
                          for g in groups],
                "anchors":anchors,
                "tables":int(doc.Tables.Count), "toc":int(doc.TablesOfContents.Count),
                "inline_images":int(doc.InlineShapes.Count)}

    def apply_format_plan(self, document_id, plan_ref, request_id, track_changes=True):
        def prepare(doc):
            _, tracked, rules, pages, expected_fingerprint, preview, _ = self.get_format_plan(document_id, plan_ref)
            if tracked != track_changes:
                raise WordError("STALE_TARGET", "编辑模式已改变，请重新审查。")
            _, fingerprint, changes, _ = self.format_plan_scan(doc, rules, pages, track_changes, False)
            if fingerprint != expected_fingerprint:
                raise WordError("STALE_TARGET", "排版目标在审查后已改变，请重新审查。")
            def execute():
                verified = {"paragraphs": 0, "sections": 0}
                for (kind, index), values in changes.items():
                    try:
                        if kind == "paragraph":
                            p = doc.Content.Paragraphs.Item(index)
                            keys = values.keys()
                            font = p.Range.Font if keys & FONT.keys() else None
                            fmt = p.Format if keys & PARAGRAPH.keys() else None
                            apply_properties(font, values, FONT)
                            apply_properties(fmt, values, PARAGRAPH)
                            actual = properties_of(values, font, fmt)
                        else:
                            page = doc.Sections.Item(index).PageSetup
                            apply_properties(page, values, PAGE)
                            actual = properties_of(values, page=page)
                        if any(not matches(actual[key], value) for key, value in values.items()):
                            raise ValueError("Office read-back differs")
                        verified["paragraphs" if kind == "paragraph" else "sections"] += 1
                    except Exception as error:
                        failed = WordError("PARTIAL_APPLY", "排版变更未能全部回读验证，请检查 Word。")
                        failed.results = {**verified, "unverified_target": {kind: index}}
                        raise failed from error
                return {**verified, "count": sum(verified.values()), "manual_count": preview["manual_count"],
                        "groups": [{"label": item["label"], "verified_changes": item["change_count"]}
                                   for item in preview["groups"]]}
            return execute
        return self.layout_write(document_id, "format plan", request_id, [plan_ref], prepare, track_changes)
