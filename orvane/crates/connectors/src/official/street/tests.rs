//! Chiffres inventés, sous la forme exacte de chaque source.

use super::*;

fn find<'a>(all: &'a [Series], key: &str) -> &'a Series {
    all.iter()
        .find(|s| s.key == key)
        .unwrap_or_else(|| panic!("{key} absent"))
}

#[test]
fn volatility_closes_come_from_both_layouts() {
    let lines = |head: &str, one: &dyn Fn(i32) -> String| {
        let dates = (0..120).map(|i| {
            let (y, m, d) = civil(day(2026, 1, 5) + i);
            format!("{m:02}/{d:02}/{y},{}\n", one(i))
        });
        let old = format!("01/02/1975,{}\n", one(0));
        format!("DATE,{head}\n{old}{}", dates.collect::<String>()).into_bytes()
    };
    let bodies: Vec<_> = INDICES
        .iter()
        .map(|name| match *name {
            "SKEW" | "SPX" | "VVIX" => lines(name, &|i| format!("{}", 100 + i)),
            _ => lines("OPEN,HIGH,LOW,CLOSE", &|i| format!("1,2,0.5,{}", 10 + i)),
        })
        .collect();
    let read = volatility(&bodies).unwrap();
    assert_eq!(read.len(), 10);
    let (vix, spx) = (find(&read, "VIX"), find(&read, "SPX"));
    assert_eq!((vix.values[0], spx.values[119]), (10.0, 219.0));
    // Rien d'avant 1990.
    assert_eq!((spx.days.len(), spx.days[0]), (120, day(2026, 1, 5)));
    let mut short = bodies;
    short[0].truncate(200);
    assert!(volatility(&short).is_err());
}

#[test]
fn settlement_dates_avoid_holidays() {
    // Dates publiées par la FINRA pour 2026, puis deux cas rares.
    assert_eq!(settlements(2026, 1), [day(2026, 1, 15), day(2026, 1, 30)]);
    assert_eq!(settlements(2026, 2), [day(2026, 2, 13), day(2026, 2, 27)]);
    assert_eq!(settlements(2026, 5), [day(2026, 5, 15), day(2026, 5, 29)]);
    assert_eq!(
        settlements(2026, 11),
        [day(2026, 11, 13), day(2026, 11, 30)]
    );
    // 15 février 2027 : fête des Présidents. 31 mai 2027 : jour du Souvenir.
    assert_eq!(settlements(2027, 2)[0], day(2027, 2, 12));
    assert_eq!(settlements(2027, 5)[1], day(2027, 5, 28));
    // Vendredi saint 2022, le 15 avril.
    assert_eq!(easter(2022), day(2022, 4, 17));
    assert_eq!(settlements(2022, 4)[0], day(2022, 4, 14));
    // 4 juillet 2026, un samedi : fermé la veille. Nouvel An 2028, un samedi : ouvert la veille.
    assert!(is_closed(day(2026, 7, 3)) && !is_closed(day(2027, 12, 31)));
    assert!(is_closed(day(2026, 11, 26)) && !is_closed(day(2026, 11, 27)));
}

#[test]
fn short_positions_line_up_over_time() {
    let interest = |date: &str, quote: &str, rows: &[(&str, &str, i64, i64, &str)]| {
        let line = |cells: Vec<String>| {
            cells
                .iter()
                .map(|c| format!("{quote}{c}{quote}"))
                .collect::<Vec<_>>()
                .join("|")
                + "\n"
        };
        let head = "accountingYearMonthNumber|symbolCode|issueName|issuerServicesGroupExchangeCode|\
            marketClassCode|currentShortPositionQuantity|previousShortPositionQuantity|\
            stockSplitFlag|averageDailyVolumeQuantity|daysToCoverQuantity|revisionFlag|\
            changePercent|changePreviousNumber|settlementDate";
        let mut text = line(head.split('|').map(str::to_owned).collect());
        for (symbol, market, now, before, split) in rows {
            let (now, before) = (now.to_string(), before.to_string());
            // Un guillemet dans un nom ne gêne que les anciens fichiers, qui n'en mettent pas autour.
            let name = if quote.is_empty() {
                "Une \"Société\""
            } else {
                "Une Société"
            };
            text += &line(
                [
                    "1", symbol, name, "A", market, &now, &before, split, "500000", "2.0", "", "0",
                    "0", date,
                ]
                .map(str::to_owned)
                .into(),
            );
        }
        let (name, day, short) = given(text.as_bytes()).unwrap();
        assert_eq!(
            (name, iso(day)),
            (format!("finra-releve-{date}"), date.into())
        );
        short
    };
    let session = |date: &str, short: i64| {
        let text = format!(
            "Date|Symbol|ShortVolume|ShortExemptVolume|TotalVolume|Market\n\
             {date}|AAA|{short}|0|1000000|Q\n{date}|BRK/B|300000.5|0|600001|N\n2\n"
        );
        let (name, _, short) = given(text.as_bytes()).unwrap();
        assert!(name.starts_with("finra-seance-2026-12-2"));
        short
    };
    let october = interest("2026-10-30", "", &[("AAA", "NYSE", 1_000_000, 900_000, "")]);
    let middle = interest(
        "2026-11-13",
        "\"",
        &[("AAA", "NYSE", 2_100_000, 1_000_000, "S")],
    );
    let november = interest(
        "2026-11-30",
        "\"",
        &[
            // La position du milieu du mois a été corrigée depuis.
            ("AAA", "NYSE", 2_200_000, 2_000_000, ""),
            ("BRK.B", "NYSE", 400_000, 0, ""),
            ("OTCX", "OTC", 9_000_000, 9_000_000, ""),
            ("TINY", "NNM", 99_000, 20_000, ""),
        ],
    );
    let bodies = [
        november,
        middle,
        october,
        session("20261221", 200_000),
        session("20261222", 600_000),
        Vec::new(),
    ];
    let read = shorts(&bodies).unwrap();
    // Le premier relevé donne aussi la position d'avant : elle date du 15 octobre.
    let dates = [(10, 15), (10, 30), (11, 13), (11, 30)].map(|(m, d)| day(2026, m, d));
    assert_eq!(
        (read.days, read.session),
        (dates.into(), Some(day(2026, 12, 22)))
    );
    // Hors bourse et négligeables sont écartés.
    assert_eq!(read.rows.len(), 2);
    let [aaa, brk] = [&read.rows[0], &read.rows[1]];
    let line = [900_000, 1_000_000, 2_000_000, 2_200_000].map(Some);
    assert_eq!((&aaa.positions[..], aaa.volume), (&line[..], 500_000));
    assert_eq!((&aaa.splits[..], &brk.splits[..]), (&[2][..], &[][..]));
    assert_eq!((aaa.day_share, aaa.month_share), (Some(0.6), Some(0.4)));
    assert_eq!(brk.positions, [None, None, Some(0), Some(400_000)]);
    assert_eq!(brk.day_share, Some(0.5));
    // Rien d'ajouté : rien à montrer, sans erreur. Un autre fichier est refusé.
    assert_eq!(shorts(&[]).unwrap(), Shorts::default());
    assert!(given(b"un autre fichier").is_err() && given(b"").is_err());
}

#[test]
fn sovereign_yields_keep_their_country_and_term() {
    let since = day(2026, 11, 1);
    let bodies = [
        "Interest Rate,,,(Unit : %)\nDate,1Y,2Y,10Y\n1974/9/24,10.3,9.3,-\n2026/11/30,1.6,1.8,2.7\n",
        "Interest Rate (December 2026),,,(Unit : %)\nDate,1Y,2Y,10Y\n2026/12/1,1.7,-,2.72\n\n",
        "\u{feff}\"\";BBSIS.D.I.ZST.ZI.EUR.S1311.B.A604.R02XX.R.A.A._Z._Z.A;\
         BBSIS.D.I.ZST.ZI.EUR.S1311.B.A604.R02XX.R.A.A._Z._Z.A_FLAGS;\
         BBSIS.D.I.ZST.ZI.EUR.S1311.B.A604.R10XX.R.A.A._Z._Z.A;\
         BBSIS.D.I.ZST.ZI.EUR.S1311.B.A604.R10XX.R.A.A._Z._Z.A_FLAGS\n\
         \"\";Courbe;;Courbe;\nEinheit;Prozent;;Prozent;\n2026-12-01;2,11;;3,36;\n\
         2026-12-25;.;Kein Wert vorhanden;.;Kein Wert vorhanden\n",
        r#"{"observations":[{"d":"2026-12-22","BD.CDN.2YR.DQ.YLD":{"v":"3.1"},
            "BD.CDN.LONG.DQ.YLD":{"v":"4.2"},"BD.CDN.10YR.DQ.YLD":{}}]}"#,
        "DATE,IUDSNPY,IUDMNPY,IUDLNPY\n01 Dec 2026,4.9129,5.2348,5.5212\n",
        "KEY,REF_AREA,TIME_PERIOD,OBS_VALUE\nIRS,FR,2026-11,3.9\nIRS,IT,2026-11,4.1\n",
    ]
    .map(|t| t.as_bytes().to_vec());
    let read = sovereigns(&bodies, since).unwrap();
    let last = |key: &str| {
        let s = find(&read, key);
        (
            *s.days.last().unwrap(),
            *s.values.last().unwrap(),
            s.days.len(),
        )
    };
    assert_eq!(last("JP|10Y"), (day(2026, 12, 1), 2.72, 2));
    assert_eq!(last("JP|2Y"), (day(2026, 11, 30), 1.8, 1));
    assert_eq!(last("DE|2Y"), (day(2026, 12, 1), 2.11, 1));
    assert_eq!(last("DE|10Y").1, 3.36);
    assert_eq!((last("CA|2Y").1, last("CA|30Y").1), (3.1, 4.2));
    assert_eq!((last("GB|5Y").1, last("GB|20Y").1), (4.9129, 5.5212));
    assert_eq!(last("M|IT"), (day(2026, 11, 30), 4.1, 1));
    // Une source muette n'enlève que son pays.
    let mut bodies = bodies;
    bodies[3].clear();
    bodies[5].clear();
    let read = sovereigns(&bodies, since).unwrap();
    assert!(
        read.iter()
            .all(|s| !s.key.starts_with("CA") && !s.key.starts_with('M'))
    );
    assert_eq!(find(&read, "GB|10Y").values, [5.2348]);
}
#[test]
fn sovereign_addresses_carry_their_first_day() {
    let calls = sovereign_calls("2016-12-23");
    assert!(calls[4].url.contains("Datefrom=23/Dec/2016"));
    assert!(calls[2].url.ends_with("startPeriod=2016-12-23"));
    assert!(calls[5].url.ends_with("startPeriod=2016-12"));
}

#[test]
fn prospects_say_when_they_were_made() {
    let body = br#"[{"page":1,"lastupdated":"2026-06-11"},[
        {"country":{"id":"US"},"date":"2027","value":2.1},
        {"country":{"id":"US"},"date":"2026","value":2.2},
        {"country":{"id":"XC"},"date":"2026","value":1.1},
        {"country":{"id":"XM"},"date":"2026","value":5.0},
        {"country":{"id":"1T"},"date":"2026","value":2.5},
        {"country":{"id":"FR"},"date":"2026","value":null}]]"#;
    let read = prospects(body).unwrap();
    let keys: Vec<&str> = read.iter().map(|s| s.key.as_str()).collect();
    assert_eq!(keys, ["US", "XM", "XW", "updated"]);
    assert_eq!(read[0].values, [2.2, 2.1]);
    assert_eq!((read[1].values[0], read[2].values[0]), (1.1, 2.5));
    assert_eq!(read[3].days[0], day(2026, 6, 11));
}

#[test]
fn headlines_survive_a_silent_source() {
    let rss = "<rss><channel><item><title> Une décision </title><link>https://exemple.org/a</link>\
        <description>Une décision</description><pubDate>Mon, 21 Dec 2026 21:00:00 GMT</pubDate>\
        </item></channel></rss>";
    // La Banque du Canada écrit en RSS 1.0 : ses articles suivent le canal.
    let rdf = "<?xml version=\"1.0\"?><rdf:RDF xmlns:rdf=\"x\" xmlns=\"y\" xmlns:dc=\"z\">\
        <channel rdf:about=\"a\"><title>Fil</title><items><rdf:Seq><rdf:li rdf:resource=\"b\"/>\
        </rdf:Seq></items></channel><item rdf:about=\"b\"><title><![CDATA[Un taux]]></title>\
        <link>https://exemple.org/b</link><description>Détail</description>\
        <dc:date>2026-12-09T10:00:00-05:00</dc:date></item></rdf:RDF>";
    let bodies = [
        rss.into(),
        Vec::new(),
        b"<html>panne</html>".to_vec(),
        rdf.into(),
        br#"{"data":[{"details":[{"annType":"announcements-new-listings","title":"AAA arrive",
            "url":"https://www.okx.com/a","pTime":"1797330956253"}]}]}"#
            .to_vec(),
        br#"{"result":[{"title":"Entretien","body":"<p>De <b>10 h</b> \u00e0 11 h</p>",
            "publication_timestamp":1797518147921}]}"#
            .to_vec(),
    ];
    let read = headlines(&bodies).unwrap();
    let kinds: Vec<_> = read.iter().map(|n| n.kind).collect();
    assert_eq!(kinds, ["fed", "boc", "okx", "deribit"]);
    assert_eq!(
        (read[0].title.as_str(), read[0].detail.as_str()),
        ("Une décision", "")
    );
    assert_eq!(
        (read[2].date.as_str(), read[2].detail.as_str()),
        ("2026-12-15T10:35:56Z", "new listings")
    );
    assert_eq!(read[3].detail, "De 10 h à 11 h");
    let canada = (read[1].title.as_str(), read[1].date.as_str());
    assert_eq!(canada, ("Un taux", "2026-12-09T10:00:00-05:00"));
    assert!(headlines(&[Vec::new(), Vec::new()]).is_err());
}
