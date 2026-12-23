//! Chiffres inventés, sous la forme exacte de chaque source.

use super::*;

fn page(rows: &str) -> String {
    let years = "<th id=\"a\">2026</th><th>2027</th><th>Longer run</th>".repeat(3);
    format!(
        "<table class=\"x\"><thead><tr>\n<th rowspan=\"2\">Variable</th>\n\
         <th colspan=\"3\">Median<a href=\"#n\"><sup>1</sup></a></th><th>Central Tendency</th>\
         <th>Range</th></tr><tr>{years}</tr></thead><tbody>{rows}</tbody></table>\
         <table><tr><th></th><th>2025</th></tr><tr><th>Actual</th><td>1</td></tr></table>\
         <table><thead><tr><th>Midpoint of target range or target level (Percent)*</th>\
         <th>2026</th><th>2027</th><th>Longer run</th></tr></thead><tbody>\
         <tr><th>4.125</th><td>18</td><td>&nbsp;</td><td></td></tr>\
         <tr><th>4.000</th><td></td><td></td><td></td></tr>\
         <tr><th>3.625</th><td></td><td>17</td><td>16</td></tr></tbody></table>"
    )
}
fn line(name: &str, cells: [&str; 9]) -> String {
    let cells: String = cells
        .iter()
        .map(|c| format!("<td class=\"data\">{c}</td>"))
        .collect();
    format!("<tr>\n<th class=\"stub\">{name}</th>{cells}</tr>")
}

#[test]
fn fed_pages_give_medians_ranges_and_dots() {
    let same = [
        "2.0",
        "2.1",
        "2.2",
        "1.9–2.1",
        "2.1",
        "2.0-2.2",
        "-0.5–2.6",
        "2.0–2.9",
        "1.7–2.5",
    ];
    let core = [
        "3.3",
        "2.7",
        "",
        "3.3&ndash;3.4",
        "2.6–2.9",
        "",
        "3.1–3.6",
        "2.2–3.0",
        "",
    ];
    let rows = [
        line("Change in real GDP", same),
        line("September projection", ["9"; 9]),
        line("Unemployment rate", same),
        line("PCE inflation", same),
        line("Core PCE inflation<a href=\"#n\"><sup>4</sup></a>", core),
        "<tr><td colspan=\"10\">Memo: Projected appropriate policy path</td></tr>".into(),
        line("Federal funds rate", same),
    ];
    let call = Call {
        key: "20261209".into(),
        ..String::new().into()
    };
    let kept = shorten_round(&call, page(&rows.concat()).as_bytes(), 0).unwrap();
    let read = rounds(&[b"calendrier".to_vec(), Vec::new(), kept]).unwrap();
    assert_eq!(read.len(), 1);
    let round = &read[0];
    assert_eq!(round.day, day(2026, 12, 9));
    assert_eq!(round.horizons, ["2026", "2027", "longer"]);
    let keys: Vec<&str> = round.lines.iter().map(|l| l.key.as_str()).collect();
    assert_eq!(keys, ["growth", "jobless", "inflation", "core", "rate"]);
    let growth = &round.lines[0];
    assert_eq!(growth.median, [Some(2.0), Some(2.1), Some(2.2)]);
    assert_eq!(growth.central[1..], [Some((2.1, 2.1)), Some((2.0, 2.2))]);
    assert_eq!(growth.range[0], Some((-0.5, 2.6)));
    // L'inflation sous-jacente n'a pas de projection à long terme.
    assert_eq!(
        (round.lines[3].median[2], round.lines[3].central[0]),
        (None, Some((3.3, 3.4)))
    );
    assert_eq!(
        round.dots,
        [(4.125, vec![18, 0, 0]), (3.625, vec![0, 17, 16])]
    );
    assert!(shorten_round(&call, b"<table><tr><th>Variable</th></tr></table>", 0).is_err());
    assert!(rounds(&[Vec::new()]).is_err());
}

#[test]
fn each_fed_meeting_is_asked_once() {
    // L'une des adresses porte une lettre de plus.
    let links = ["20261209", "e20220316", "20210317", "20261209"]
        .map(|n| format!("<a href=\"/monetarypolicy/fomcprojtabl{n}.htm\">HTML</a>"));
    let calls = round_calls(&[links.concat().into_bytes()], 0).unwrap();
    let keys: Vec<&str> = calls.iter().map(|c| c.key.as_str()).collect();
    assert_eq!(keys, ["20210317", "20220316", "20261209"]);
    assert!(
        calls[1]
            .url
            .ends_with("/monetarypolicy/fomcprojtable20220316.htm")
    );
    assert_eq!(calls[1].keep, "fed-e20220316");
    assert!(round_calls(&[b"rien".to_vec()], 0).is_err());
}

#[test]
fn ecb_projections_and_survey_keep_their_round() {
    let staff = "KEY,FREQ,REF_AREA,PD_ITEM,SERIES_DENOM,PD_SEAS_EX,PD_ORIGIN,TIME_PERIOD,OBS_VALUE\n\
        x,A,U2,HIC,A,S26,0000,2026,3.0\nx,A,U2,HIC,A,A26,0000,2026,3.1\nx,A,U2,HIC,A,A26,0000,2027,2.9\n";
    let survey = "KEY,FCT_TOPIC,FCT_HORIZON,TIME_PERIOD,OBS_VALUE\nx,HICP,2027,2026-Q3,2.1\n\
        x,HICP,2027,2026-Q4,2.4\nx,HICP,LT,2026-Q4,2.0\nx,HICP,P21M,2028-Q2,2.2\n";
    let bodies = [staff.as_bytes().to_vec(), survey.as_bytes().to_vec()];
    let read = projections(&bodies).unwrap();
    let keys: Vec<&str> = read.iter().map(|s| s.key.as_str()).collect();
    assert_eq!(keys, ["P|S26|HIC", "P|A26|HIC", "S|HICP|2027", "S|HICP|LT"]);
    assert_eq!(read[1].days, [day(2026, 12, 31), day(2027, 12, 31)]);
    // L'enquête du quatrième trimestre paraît fin octobre.
    assert_eq!(read[2].days, [day(2026, 7, 31), day(2026, 10, 31)]);
    let alone = projections(&[Vec::new(), bodies[1].clone()]).unwrap();
    assert_eq!(alone.len(), 2);
    assert!(projections(&[Vec::new(), Vec::new()]).is_err());
}
