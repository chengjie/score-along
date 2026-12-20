use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Reed {
    hole: u8,
    draw: bool,
    slide: bool,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(tag = "type", deny_unknown_fields)]
enum Answer {
    #[serde(rename = "training", rename_all = "camelCase")]
    Training {
        variant: u8,
        bpm: u8,
        rating: Option<u8>,
        voiced_ms: Option<u32>,
        metrics: [Option<u8>; 6],
    },
    #[serde(rename = "choice")]
    Choice { index: u8, text: String },
    #[serde(rename = "hold", rename_all = "camelCase")]
    Hold { voiced_ms: u32, mean_cents: f64 },
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Report {
    onset_ms: u32,
    pause_ms: u32,
    spread: u32,
    segments: [Option<i32>; 3],
}
#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Attempt {
    report: Option<Report>,
    id: String,
    time: i64,
    skill: String,
    target: i32,
    passed: bool,
    duration: i64,
    score: u8,
    session_id: Option<String>,
    instrument: String,
    kind: String,
    scoring_version: u8,
    a4: Option<u16>,
    tolerance: Option<u8>,
    top_d: Option<bool>,
    reed: Option<Reed>,
    answer: Option<Answer>,
}

pub fn init(db: &mut Connection) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    match version {
        0 => tx.execute_batch(include_str!("../migrations/001_context.sql"))?,
        1 | 2 => (),
        _ => return Err(rusqlite::Error::InvalidQuery),
    }
    if version < 2 {
        tx.execute_batch(include_str!("../migrations/002_report.sql"))?;
    }
    tx.commit()
}

fn valid(a: &Attempt) -> bool {
    if let Some(r) = &a.report {
        if a.kind != "hold" || r.onset_ms > 3000 || r.pause_ms > 3000 || r.spread > 12000 {
            return false;
        }
    }
    if a.id.is_empty()
        || a.id.len() > 80
        || !matches!(&a.session_id,Some(s) if !s.is_empty() && s.len()<=80)
        || !(0..=253402300799999).contains(&a.time)
        || a.score > 100
        || !(0..=127).contains(&a.target)
        || !(a.scoring_version == 1
            || (a.scoring_version == 2 && a.kind == "hold" && a.report.is_some()))
        || !matches!(a.a4, Some(400..=480))
        || !matches!(a.tolerance, Some(1..=100))
        || a.top_d.is_none()
        || !matches!(
            a.instrument.as_str(),
            "harmonica" | "voice" | "piano" | "guitar" | "general" | "theory"
        )
    {
        return false;
    }
    if let Some(r) = &a.reed {
        if !(1..=12).contains(&r.hole) || a.instrument != "harmonica" {
            return false;
        }
    }
    match (a.kind.as_str(), &a.answer) {
        (
            "hold",
            Some(Answer::Hold {
                voiced_ms,
                mean_cents,
            }),
        ) => {
            (a.skill == "pitch" || (a.skill == "pitch-octave" && a.instrument == "voice"))
                && a.instrument != "theory"
                && (36..=108).contains(&a.target)
                && a.duration == 3000
                && (1..=3000).contains(voiced_ms)
                && (a.scoring_version == 1
                    || (*voiced_ms >= 1200 && i64::from(a.score) * 30 <= i64::from(*voiced_ms)))
                && mean_cents.is_finite()
                && a.passed == (a.score >= 75)
        }
        // The stored index is MIDI, a slide bit, or a row-major position on the 4 x 12 chart.
        ("drill", Some(Answer::Choice { index, text })) => {
            let Some(reed) = &a.reed else {
                return false;
            };
            let allowed = match a.skill.as_str() {
                "harp-note" => (60..=98).contains(index),
                "harp-slide" => *index <= 1,
                "harp-find" => *index < 48,
                "harp-find-in" => reed.slide && *index < 48,
                "harp-find-out" => !reed.slide && *index < 48,
                _ => false,
            };
            allowed
                && (60..=98).contains(&a.target)
                && a.duration == 0
                && !text.is_empty()
                && text.len() <= 80
                && a.score == if a.passed { 100 } else { 0 }
        }
        (
            "exercise",
            Some(Answer::Training {
                variant,
                bpm,
                rating,
                voiced_ms,
                metrics,
            }),
        ) => {
            let Some(r) = &a.reed else { return false };
            let offset = (r.hole - 1) % 4;
            let base = 60 + 12 * i32::from((r.hole - 1) / 4);
            let note = if r.hole == 12 && r.draw && r.slide && a.top_d == Some(true) {
                98
            } else {
                base + (if r.draw { [2, 5, 9, 11] } else { [0, 4, 7, 12] })[offset as usize]
                    + i32::from(r.slide)
            };
            let v = *variant;
            let (beats, held, short) = match a.skill.as_str() {
                "train-single" if v == 0 => (4, true, false),
                "train-air" if v == 0 => (4, false, false),
                "train-move" if v <= 2 && offset + v < 3 => (4, false, false),
                "train-slide" if v == 0 => (6, false, false),
                "train-scale" if v <= 2 && note == base => {
                    (if v == 2 { 13 } else { 8 }, false, false)
                }
                "train-interval" if v <= 4 && note == base => (4, false, false),
                "train-breath" if v <= 2 => (6, true, false),
                "train-beat" if v <= 2 => (8, false, v == 2),
                "train-art" if v <= 3 && ((v != 1 && v != 3) || offset < 3) => {
                    ([6, 4, 5, 4][v as usize], v == 2, v == 0)
                }
                "train-zone"
                    if v <= 4
                        && offset == 0
                        && u8::from(r.draw) + 2 * u8::from(r.slide) == v % 4 =>
                {
                    (if v == 4 { 8 } else { 4 }, false, false)
                }
                _ => return false,
            };
            if !matches!(bpm, 48 | 60 | 72 | 84 | 96 | 108 | 120)
                || a.instrument != "harmonica"
                || a.target != note
                || a.duration != (beats * 60000 + i64::from(*bpm) / 2) / i64::from(*bpm)
                || !matches!(rating, None | Some(0 | 50 | 75 | 100))
                || a.passed != (a.score >= 75)
                || metrics.iter().flatten().any(|v| *v > 100)
            {
                return false;
            }
            let measured = voiced_ms.is_some();
            let vibrato = a.skill == "train-art" && v == 2;
            metrics[0].is_some() == measured
                && metrics[1].is_some() == (measured && !held)
                && metrics[2].is_some() == (measured && !vibrato)
                && metrics[3]
                    == (if a.skill == "train-move" {
                        *rating
                    } else {
                        None
                    })
                && metrics[4]
                    == (if a.skill == "train-slide" {
                        *rating
                    } else {
                        None
                    })
                && metrics[5].is_some() == (measured && a.skill == "train-breath")
                && match voiced_ms {
                    Some(ms) => {
                        let expected = a.duration / (if short { 2 } else { 1 });
                        i64::from(*ms) <= expected + 1 && i64::from(*ms) >= expected * 2 / 5
                    }
                    None => *rating == Some(a.score),
                }
        }
        ("exercise", Some(Answer::Choice { index: _, text })) => {
            let allowed = match a.skill.as_str() {
                "ear-note" => matches!(a.target, 60 | 62 | 64 | 65 | 67 | 69 | 71 | 72),
                "ear-interval" => matches!(a.target, 61 | 62 | 63 | 64 | 65 | 67 | 68 | 69 | 72),
                "ear-theory" => (0..4).contains(&a.target),
                "beat" => (40..=126).contains(&a.target),
                "midi-keys" => a.instrument == "piano" && (0..=3).contains(&a.target),
                "guitar-standard" | "guitar-dropD" | "guitar-openG" => {
                    a.instrument == "guitar" && (38..=76).contains(&a.target)
                }
                "guitar-shift" => a.instrument == "guitar" && (0..=2).contains(&a.target),
                _ => false,
            };
            allowed
                && (a.instrument == "theory" && (a.skill.starts_with("ear-") || a.skill == "beat")
                    || a.skill.starts_with("guitar-")
                    || a.skill == "midi-keys")
                && a.reed.is_none()
                && !text.is_empty()
                && text.len() <= 240
                && a.passed == (a.score >= 75)
                && (0..=60000).contains(&a.duration)
        }
        ("choice", Some(Answer::Choice { index, text })) => {
            matches!(a.skill.as_str(), "holes" | "slide" | "octave")
                && a.instrument == "harmonica"
                && a.duration == 0
                && *index < 3
                && !text.is_empty()
                && text.len() <= 80
                && a.score == if a.passed { 100 } else { 0 }
        }
        _ => false,
    }
}

pub fn merge(db: &Connection, a: &Attempt) -> Result<bool, String> {
    let legacy = a.scoring_version == 0
        && a.answer.is_none()
        && a.report.is_none()
        && a.reed.is_none()
        && !a.id.is_empty()
        && a.id.len() <= 80
        && (0..=253402300799999).contains(&a.time)
        && a.score <= 100
        && (36..=108).contains(&a.target)
        && ((a.kind == "hold" && a.skill == "pitch" && a.instrument == "general")
            || (a.kind == "choice"
                && matches!(a.skill.as_str(), "holes" | "slide" | "octave")
                && a.instrument == "harmonica"));
    if !legacy && !valid(a) {
        return Err("备份含无效练习，已取消恢复".into());
    }
    let exists: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM attempts WHERE id=?)",
            [&a.id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if exists {
        return Ok(false);
    }
    if legacy {
        db.execute("INSERT INTO attempts(id,time,skill,target,passed,duration,score,instrument,kind) VALUES(?,?,?,?,?,?,?,?,?)",params![a.id,a.time,a.skill,a.target,a.passed,a.duration,a.score,a.instrument,a.kind]).map_err(|e|e.to_string())?;
    } else {
        insert(db, a)?
    }
    Ok(true)
}

pub fn insert(db: &Connection, a: &Attempt) -> Result<(), String> {
    if !valid(a) {
        return Err("Invalid attempt".into());
    }
    let r = a.reed.as_ref();
    let answer = serde_json::to_string(&a.answer).map_err(|e| e.to_string())?;
    db.execute(
        "INSERT INTO attempts(id,time,skill,target,passed,duration,score,session_id,instrument,
      kind,scoring_version,a4,tolerance,top_d,hole,draw,slide,answer,report)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        params![
            a.id,
            a.time,
            a.skill,
            a.target,
            a.passed,
            a.duration,
            a.score,
            a.session_id,
            a.instrument,
            a.kind,
            a.scoring_version,
            a.a4,
            a.tolerance,
            a.top_d,
            r.map(|r| r.hole),
            r.map(|r| r.draw),
            r.map(|r| r.slide),
            answer,
            a.report
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|e| e.to_string())?
        ],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub fn read(db: &Connection) -> rusqlite::Result<Vec<Attempt>> {
    let mut stmt=db.prepare("SELECT id,time,skill,target,passed,duration,score,session_id,instrument,kind,
        scoring_version,a4,tolerance,top_d,hole,draw,slide,answer,report FROM attempts ORDER BY time DESC,rowid DESC")?;
    let rows = stmt.query_map([], |row| {
        let reed = match row.get(14)? {
            Some(hole) => Some(Reed {
                hole,
                draw: row.get(15)?,
                slide: row.get(16)?,
            }),
            None => None,
        };
        let answer = row
            .get::<_, Option<String>>(17)?
            .map(|s| serde_json::from_str(&s))
            .transpose()
            .map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    17,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
        Ok(Attempt {
            report: row
                .get::<_, Option<String>>(18)?
                .map(|s| serde_json::from_str(&s))
                .transpose()
                .map_err(|_| rusqlite::Error::InvalidQuery)?,
            id: row.get(0)?,
            time: row.get(1)?,
            skill: row.get(2)?,
            target: row.get(3)?,
            passed: row.get(4)?,
            duration: row.get(5)?,
            score: row.get(6)?,
            session_id: row.get(7)?,
            instrument: row.get(8)?,
            kind: row.get(9)?,
            scoring_version: row.get(10)?,
            a4: row.get(11)?,
            tolerance: row.get(12)?,
            top_d: row.get(13)?,
            reed,
            answer,
        })
    })?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const LEGACY:&str="CREATE TABLE attempts (id TEXT PRIMARY KEY,time INTEGER NOT NULL,skill TEXT NOT NULL,target INTEGER NOT NULL,passed INTEGER NOT NULL,duration INTEGER NOT NULL,score INTEGER NOT NULL);
      INSERT INTO attempts VALUES ('old',1,'pitch',72,1,3000,83),('lesson',2,'holes',60,0,0,0);";
    #[test]
    fn training_keeps_old_rows_and_rejects_invalid_metrics() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(LEGACY).unwrap();
        init(&mut db).unwrap();
        let mut row = json!({
            "id":"training","sessionId":"system","time":100,"skill":"train-slide","target":98,
            "passed":true,"score":92,"duration":5000,"instrument":"harmonica","kind":"exercise",
            "scoringVersion":1,"a4":442,"tolerance":20,"topD":true,
            "reed":{"hole":12,"draw":true,"slide":true},
            "answer":{"type":"training","bpm":72,"variant":0,"rating":75,"voicedMs":4300,
                "metrics":[90,95,91,null,75,null]}
        });
        let attempt: Attempt = serde_json::from_value(row.clone()).unwrap();
        assert_eq!(merge(&db, &attempt), Ok(true));
        assert_eq!(merge(&db, &attempt), Ok(false));
        init(&mut db).unwrap();
        let rows = read(&db).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0], attempt);
        for (key, value) in [
            ("bpm", 0),
            ("variant", 1),
            ("rating", 100),
            ("voicedMs", 90),
        ] {
            let mut bad = row.clone();
            bad["answer"][key] = json!(value);
            assert!(!valid(&serde_json::from_value(bad).unwrap()));
        }
        row["answer"]["metrics"][0] = json!(101);
        assert!(!valid(&serde_json::from_value(row).unwrap()));
    }
    #[test]
    fn v1_report_migration() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(LEGACY).unwrap();
        db.execute_batch(include_str!("../migrations/001_context.sql"))
            .unwrap();
        init(&mut db).unwrap();
        assert_eq!(read(&db).unwrap().len(), 2);
        let row:Attempt=serde_json::from_value(json!({"id":"a","time":10,"skill":"pitch","target":60,"passed":true,
          "duration":3000,"score":90,"sessionId":"s","instrument":"voice","kind":"hold","scoringVersion":1,
          "a4":440,"tolerance":25,"topD":false,"answer":{"type":"hold","voicedMs":2800,"meanCents":1},
          "report":{"onsetMs":50,"pauseMs":150,"spread":3,"segments":[null,2,1]}})).unwrap();
        insert(&db, &row).unwrap();
        assert_eq!(read(&db).unwrap()[0], row);
    }
    #[test]
    fn legacy_upgrade_preserves_rows_and_reopens() {
        let path = std::env::temp_dir().join(format!(
            "studio-migration-{}-{}.sqlite",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        {
            let mut db = Connection::open(&path).unwrap();
            db.execute_batch(LEGACY).unwrap();
            init(&mut db).unwrap();
        }
        let mut db = Connection::open(&path).unwrap();
        init(&mut db).unwrap();
        let rows = read(&db).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].kind, "choice");
        assert_eq!(rows[1].instrument, "general");
        assert_eq!(
            (rows[1].score, rows[1].target, rows[1].duration),
            (83, 72, 3000)
        );
        assert!(rows[1].a4.is_none() && rows[1].answer.is_none());
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn incomplete_migration_rolls_back_and_future_versions_are_untouched() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(LEGACY).unwrap();
        db.execute_batch("ALTER TABLE attempts ADD COLUMN kind TEXT")
            .unwrap();
        assert!(init(&mut db).is_err());
        assert!(db.prepare("SELECT session_id FROM attempts").is_err());
        db.execute_batch("PRAGMA user_version=42").unwrap();
        assert!(init(&mut db).is_err());
        assert_eq!(
            db.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
                .unwrap(),
            42
        );
    }
    #[test]
    fn coverage_version_accepts_legacy_but_rejects_inconsistent_new_results() {
        let mut row:Attempt=serde_json::from_value(json!({"id":"check","time":10,"skill":"pitch","target":108,"passed":true,
          "duration":3000,"score":75,"sessionId":"s","instrument":"piano","kind":"hold","scoringVersion":1,
          "a4":440,"tolerance":25,"topD":false,"answer":{"type":"hold","voicedMs":2240,"meanCents":1},
          "report":{"onsetMs":50,"pauseMs":150,"spread":3,"segments":[null,2,1]}})).unwrap();
        assert!(valid(&row));
        row.scoring_version = 2;
        assert!(!valid(&row));
        row.score = 74;
        row.passed = false;
        assert!(valid(&row));
        row.score = 0;
        row.answer = Some(Answer::Hold {
            voiced_ms: 1199,
            mean_cents: 0.0,
        });
        assert!(!valid(&row));
    }
    #[test]
    fn drill_records_round_trip_alongside_legacy_rows() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(LEGACY).unwrap();
        init(&mut db).unwrap();
        let mut a: Attempt = serde_json::from_value(json!({
            "id":"r-0","time":10,"skill":"harp-find-in","target":98,"passed":true,
            "duration":0,"score":100,"sessionId":"r","instrument":"harmonica","kind":"drill",
            "scoringVersion":1,"a4":442,"tolerance":15,"topD":true,
            "reed":{"hole":12,"draw":true,"slide":true},
            "answer":{"type":"choice","index":47,"text":"12 孔 · 吸气 · 按下推键"}
        }))
        .unwrap();
        for (i, (skill, index, limit)) in [
            ("harp-find-in", 47, 48),
            ("harp-note", 98, 99),
            ("harp-slide", 1, 2),
            ("harp-find", 47, 48),
            ("harp-find-out", 35, 48),
        ]
        .into_iter()
        .enumerate()
        {
            a.id = format!("r-{i}");
            a.skill = skill.to_string();
            a.reed.as_mut().unwrap().slide = skill != "harp-find-out";
            a.answer = Some(Answer::Choice {
                index,
                text: "作答".into(),
            });
            insert(&db, &a).unwrap();
            assert_eq!(read(&db).unwrap()[0], a);
            assert!(insert(&db, &a).is_err());
            a.answer = Some(Answer::Choice {
                index: limit,
                text: "越界".into(),
            });
            assert!(!valid(&a));
        }
        init(&mut db).unwrap();
        assert_eq!(read(&db).unwrap().len(), 7);
    }

    #[test]
    fn round_trip_both_kinds_and_validate() {
        let mut db = Connection::open_in_memory().unwrap();
        init(&mut db).unwrap();
        let mut a:Attempt=serde_json::from_value(json!({"id":"a","time":10,"skill":"pitch","target":72,"passed":true,
          "duration":3000,"score":90,"sessionId":"s","instrument":"harmonica","kind":"hold","scoringVersion":1,
          "a4":442,"tolerance":25,"topD":false,"reed":{"hole":4,"draw":false,"slide":false},
          "answer":{"type":"hold","voicedMs":2810,"meanCents":-3.2}})).unwrap();
        insert(&db, &a).unwrap();
        assert!(insert(&db, &a).is_err());
        assert_eq!(read(&db).unwrap()[0], a);
        a.id = "b".into();
        a.reed.as_mut().unwrap().hole = 13;
        assert!(insert(&db, &a).is_err());
        a.reed = None;
        a.kind = "choice".into();
        a.skill = "octave".into();
        a.duration = 0;
        a.score = 100;
        a.answer = Some(Answer::Choice {
            index: 2,
            text: "4 和 5".into(),
        });
        insert(&db, &a).unwrap();
        assert_eq!(read(&db).unwrap()[0], a);
    }
}
