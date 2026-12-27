//! A date that is typed, pasted or written by an agent into a Table is that date, or is refused
//! (#117).

use super::*;
use crate::analysis::{DisplayFormat, DisplayKind, Presentation};
use crate::changeset::{CellWrite, ChangeOp, SheetOp};
use serde_json::json;

/// `log`: three records with a day, a day with a time, and a word.
fn log() -> (TempWb, u64) {
    let mut t = TempWb::new();
    t.wb.create_table_from_query("log", "SELECT i AS id, DATE '2020-01-01' AS day, TIMESTAMP '2020-01-01 08:00:00' AS moment, 'x' AS note FROM range(3) r(i)").unwrap();
    let view = t.wb.open_view(spec("log")).unwrap().view_id;
    (t, view)
}

/// Show the dates of `log` as people of this language write them.
fn speak(t: &mut TempWb, locale: &str) {
    let f = |kind| DisplayFormat { kind, decimals: 0, locale: locale.into(), timezone: "UTC".into(), plain: false, symbol: None };
    let formats = std::collections::BTreeMap::from([("day".to_string(), f(DisplayKind::Date)), ("moment".to_string(), f(DisplayKind::Datetime))]);
    t.wb.save_presentation("log", Presentation { formats, ..Default::default() }).unwrap();
}

fn cell(t: &TempWb, view: u64, row: u64, column: usize) -> String {
    t.wb.fetch(view, row, 1).unwrap().rows[0][column].as_str().unwrap_or_default().to_string()
}

#[test]
fn a_date_typed_into_a_table_is_read_as_in_a_cell() {
    // `None`: refused.
    let cases: &[(&str, &str, Option<&str>)] = &[
        ("en-US", "4/1/27", Some("2027-04-01")),
        ("en-US", "4/1/2027", Some("2027-04-01")),
        ("en-US", " 4-1-27 ", Some("2027-04-01")),
        ("en-US", "4/1/35", Some("1935-04-01")),
        ("en-US", "2027-01-04", Some("2027-01-04")),
        ("en-US", "2027/1/4", Some("2027-01-04")),
        ("en-US", "4-Jan-27", None),
        ("en-US", "Jan-4-27", Some("2027-01-04")),
        ("en-US", "13/1/27", None),
        ("en-US", "4/1", None),
        ("en-US", "46391", None),
        ("en-US", "14:30", None),
        ("en-US", "4/1/27 14:30", None),
        ("en-US", "4/1/27 x", None),
        ("en-US", "4/1/27 00:00", Some("2027-04-01")),
        ("en-US", "2027-01-04 14:30", None),
        ("en-US", "2027-01-04T14:30:00", None),
        ("en-US", "2027-01-04 2:30 pm", None),
        ("en-US", "2027-01-04 x", None),
        ("en-US", "2027-01-04x", None),
        ("en-US", "2027-13-04", None),
        ("en-US", "2027-01-04 00:00:00", Some("2027-01-04")),
        ("en-US", "2027-01-04T00:00:00Z", Some("2027-01-04")),
        ("en-GB", "2027-01-04T00:00:00.000Z", Some("2027-01-04")),
        ("en-US", "2027-01-04 00:00:00+00", Some("2027-01-04")),
        ("en-US", "2027-01-04T00:00:00+00:00", Some("2027-01-04")),
        ("en-US", "2027-01-04T00:00:00.000-00:00", Some("2027-01-04")),
        ("en-US", "2027-01-04 12:00 am", Some("2027-01-04")),
        ("en-US", "2027-01-04 12:00 pm", None),
        ("en-US", "2027-01-04T00:00:01Z", None),
        ("en-US", "2027-01-04T14:30:00Z", None),
        ("en-US", "2027-01-04T00:00:00+05:30", None),
        ("en-US", "2027-01-04T00:00:00-05:00", None),
        ("en-US", "2027-01-04Z", None),
        ("en-US", "abc", None),
        ("ja-JP", "4/1/27", Some("2027-04-01")),
        ("en-GB", "4/1/27", Some("2027-01-04")),
        ("en-GB", "13/1/27", Some("2027-01-13")),
        ("en-GB", "4-Jan-27", Some("2027-01-04")),
        ("en-GB", "1/13/27", None),
        ("en-GB", "2027-04-01", Some("2027-04-01")),
        ("en-GB", "2027-04-01 14:30", None),
        ("de-DE", "04.01.2027", Some("2027-01-04")),
        ("fr-FR", "04/01/2027", Some("2027-01-04")),
        ("hi-IN", "4/1/2027", Some("2027-01-04")),
    ];
    let (mut t, v) = log();
    for (locale, text, want) in cases {
        speak(&mut t, locale);
        t.wb.edit(v, &[edit(0, "day", "2020-01-01")]).unwrap();
        let done = t.wb.edit(v, &[edit(0, "day", text), edit(0, "note", "y")]);
        assert_eq!(cell(&t, v, 0, 1), want.unwrap_or("2020-01-01"), "{text} in {locale}");
        match want {
            Some(_) => { done.unwrap(); }
            None => assert_eq!(done.unwrap_err().to_string(), format!("{text:?} is not a date, which \"day\" holds")),
        }
    }
}

#[test]
fn a_date_with_a_time_typed_into_a_table_is_read_as_in_a_cell() {
    let (mut t, v) = log();
    for (locale, text, want) in [
        ("en-US", "4/1/27 14:30", Some("2027-04-01 14:30:00")),
        ("en-US", "4/1/2027 2:30:15 pm", Some("2027-04-01 14:30:15")),
        ("en-US", "4/1/27", Some("2027-04-01 00:00:00")),
        ("en-US", "2027-01-04 14:30:15.25", Some("2027-01-04 14:30:15.25")),
        ("en-US", "2027-01-04T14:30", Some("2027-01-04 14:30:00")),
        ("en-US", "2027-01-04 12:00 am", Some("2027-01-04 00:00:00")),
        ("en-US", "2027/1/4 12:00 am", Some("2027-01-04 00:00:00")),
        ("en-US", "2027-01-04 12:00 pm", Some("2027-01-04 12:00:00")),
        ("en-US", "2027-01-04 2:30 pm", Some("2027-01-04 14:30:00")),
        ("en-GB", "2027/1/4 2:30:15 PM", Some("2027-01-04 14:30:15")),
        ("en-US", "2027-01-04T2:30pm", Some("2027-01-04 14:30:00")),
        ("en-US", "2027-01-04 14:30 pm", None),
        ("en-US", "0027-01-04 2:30 pm", None),
        ("en-US", "2027-01-04T14:30:00Z", Some("2027-01-04 14:30:00")),
        ("en-US", "2027-01-04T14:30:00.000Z", Some("2027-01-04 14:30:00")),
        ("en-US", "2027-01-04 14:30:00 UTC", Some("2027-01-04 14:30:00")),
        ("en-US", "0044-03-15 (BC) 08:00:00", Some("0044-03-15 (BC) 08:00:00")),
        ("en-US", "13/1/27 14:30", None),
        ("en-US", "2027-01-04 x", None),
        ("en-US", "14:30", None),
        ("en-GB", "4/1/27 14:30", Some("2027-01-04 14:30:00")),
        ("de-DE", "13.01.2027 00:13", Some("2027-01-13 00:13:00")),
    ] {
        speak(&mut t, locale);
        t.wb.edit(v, &[edit(0, "moment", "2020-01-01")]).unwrap();
        let done = t.wb.edit(v, &[edit(0, "moment", text)]);
        assert_eq!(cell(&t, v, 0, 2), want.unwrap_or("2020-01-01 00:00:00"), "{text} in {locale}");
        if want.is_none() {
            assert_eq!(done.unwrap_err().to_string(), format!("{text:?} is not a date and time, which \"moment\" holds"));
        }
    }
}

#[test]
fn dates_pasted_over_the_edge_of_a_table_are_read_the_same_and_all_or_none() {
    let (mut t, _) = log();
    let (sheet, v) = (t.wb.sheet_table("log").unwrap().unwrap().sheet, t.wb.shared.table_view("log").id);
    let beside = [sheet_input(1, 5, "4/1/27")];
    t.wb.area_write(sheet, v, &[edit(0, "day", "4/1/27"), edit(1, "day", "12/31/99"), edit(4, "moment", "4/1/27 14:30")], &beside).unwrap();
    assert_eq!((cell(&t, v, 0, 1), cell(&t, v, 1, 1), cell(&t, v, 4, 2)), ("2027-04-01".into(), "1999-12-31".into(), "2027-04-01 14:30:00".into()));
    // The cell beside it holds the same day.
    assert_eq!(t.wb.sheets().model().unwrap().get_model().get_cell_value_by_index(sheet, 2, 6).unwrap(), ironcalc::base::cell::CellValue::Number(46_478.0));
    for refused in ["13/1/27", "2027-01-04 14:30"] {
        assert!(t.wb.area_write(sheet, v, &[edit(0, "day", "5/1/27"), edit(1, "day", refused)], &[sheet_input(1, 5, "x")]).is_err(), "{refused}");
        assert_eq!((cell(&t, v, 0, 1), cell(&t, v, 1, 1)), ("2027-04-01".into(), "1999-12-31".into()), "{refused}");
    }
}

#[test]
fn a_year_of_four_digits_is_the_one_that_was_typed_and_a_rule_sees_the_date() {
    let (mut t, v) = log();
    t.wb.edit(v, &[edit(0, "day", "0027-01-04")]).unwrap();
    assert_eq!(cell(&t, v, 0, 1), "0027-01-04");
    let rule = crate::tools::Validation { column: "day".into(), rule: crate::tools::Rule::Date { min: Some("2027-01-01".into()), max: None }, warn: false };
    t.wb.set_validations("log", vec![rule]).unwrap();
    t.wb.edit(v, &[edit(0, "day", "4/1/27")]).unwrap();
    assert!(t.wb.edit(v, &[edit(0, "day", "4/1/26")]).unwrap_err().to_string().contains("2027-01-01 or later"));
}

#[test]
fn the_preview_of_an_agents_cells_shows_the_date_that_will_be_there() {
    let (mut t, v) = log();
    let sheet = { let at = t.wb.sheet_table("log").unwrap().unwrap().sheet; t.wb.sheets().name_of(at).unwrap() };
    let write = |value: &str| ChangeOp::Batch { ops: vec![SheetOp::WriteCells { sheet: sheet.clone(), cells: vec![CellWrite { row: 1, column: 1, value: value.into() }] }] };
    let effect = t.wb.preview_change("agent:a", &write("4/1/27"), 5).unwrap();
    let sample = &effect.sheet_effect.as_ref().unwrap().samples[0];
    assert_eq!((sample.before.as_str(), sample.after.as_str()), ("2020-01-01", "2027-04-01"));
    for refused in ["13/1/27", "2027-01-04 14:30"] {
        let e = format!("{:#}", t.wb.preview_change("agent:a", &write(refused), 5).unwrap_err());
        assert!(e.contains("is not a date, which \"day\" holds"), "{refused}: {e}");
    }
    assert_eq!(cell(&t, v, 0, 1), "2020-01-01", "a preview writes nothing");
}

#[test]
fn rows_that_an_agent_adds_have_the_dates_it_wrote() {
    let (mut t, _) = log();
    let add = |day: &str, moment: &str| ChangeOp::AppendRows { table: "log".into(), columns: vec!["id".into(), "DAY".into(), "moment".into()], rows: vec![vec![json!(9), json!(day), json!(moment)], vec![json!(10), json!(null), json!(null)]] };
    let mut added = |locale: &str, day: &str, moment: &str| {
        speak(&mut t, locale);
        t.wb.preview_change("agent:a", &add(day, moment), 5).map(|e| {
            let row = &e.tables[0].sample_inserted[0];
            (row["day"].as_str().unwrap().to_string(), row["moment"].as_str().unwrap().to_string())
        })
    };
    let of = |day: &str, moment: &str| (day.to_string(), moment.to_string());
    assert_eq!(added("en-US", "4/1/27", "4/1/27 14:30").unwrap(), of("2027-04-01", "2027-04-01 14:30:00"));
    assert_eq!(added("en-GB", "4/1/27", "4/1/27 14:30").unwrap(), of("2027-01-04", "2027-01-04 14:30:00"));
    assert_eq!(added("en-US", "2027-01-04", "2027-01-04T14:30:15").unwrap(), of("2027-01-04", "2027-01-04 14:30:15"));
    for (day, moment, why) in [
        ("13/1/27", "4/1/27", "row 1: \"13/1/27\" is not a date, which \"DAY\" holds"),
        ("2027-01-04 14:30", "4/1/27", "row 1: \"2027-01-04 14:30\" is not a date, which \"DAY\" holds"),
        ("4/1/27", "13/1/27 14:30", "row 1: \"13/1/27 14:30\" is not a date and time, which \"moment\" holds"),
        ("soon", "4/1/27", "row 1: \"soon\" is not a date, which \"DAY\" holds"),
    ] {
        assert_eq!(format!("{:#}", added("en-US", day, moment).unwrap_err()), why);
    }
}

#[test]
fn a_day_without_end_is_typed_filled_down_and_added() {
    let (mut t, v) = log();
    for word in ["infinity", "-infinity", "Infinity"] {
        t.wb.edit(v, &[edit(0, "day", word), edit(0, "moment", word), edit(1, "day", "2020-01-01"), edit(1, "moment", "2020-01-01")]).unwrap();
        let ids: Vec<i64> = t.wb.fetch(v, 0, 2).unwrap().ids.clone();
        for column in ["day", "moment"] {
            t.wb.table_fill(v, column, &ids[..1], &ids[1..], false, false).unwrap();
        }
        let want = word.to_lowercase();
        assert_eq!((cell(&t, v, 1, 1), cell(&t, v, 1, 2)), (want.clone(), want), "{word}");
    }
    let op = ChangeOp::AppendRows { table: "log".into(), columns: vec!["day".into()], rows: vec![vec![json!("infinity")]] };
    assert_eq!(t.wb.preview_change("agent:a", &op, 5).unwrap().tables[0].sample_inserted[0]["day"], "infinity");
}

#[test]
fn rows_that_were_approved_have_the_dates_of_the_preview() {
    let (mut t, v) = log();
    let row = |day: &str, moment: &str| vec![json!(9), json!(day), json!(moment)];
    let op = ChangeOp::AppendRows {
        table: "log".into(),
        columns: vec!["id".into(), "day".into(), "moment".into()],
        rows: vec![row("4/1/27", "4/1/27 14:30"), row("2027-01-04T00:00:00.000Z", "2027-01-04 12:00 am")],
    };
    let effect = t.wb.preview_change("agent:a", &op, 5).unwrap();
    let n = crate::changeset::NewChangeset { op: &op, title: "rows", rationale: "", proposer: "agent:a", run: None, taint: &[], supersedes: None, operation_id: None };
    let id = t.wb.create_changeset(n, &effect).unwrap().id;
    t.wb.apply_changeset(&id, "user:a").unwrap().unwrap();
    assert_eq!((cell(&t, v, 3, 1), cell(&t, v, 3, 2)), ("2027-04-01".into(), "2027-04-01 14:30:00".into()));
    assert_eq!((cell(&t, v, 4, 1), cell(&t, v, 4, 2)), ("2027-01-04".into(), "2027-01-04 00:00:00".into()));
}
