//! Read-only decoder for one approved game stream.
//! A host must bind the stream to a consented session before routing bytes here.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum Push {
    StreamFrame {
        seq: u64,
        ts_us: u64,
        width: u16,
        height: u16,
        keyframe: bool,
        codec: String,
        data_b64: String,
    },
    StreamStop {},
    StreamUnavailable {},
}

#[derive(Default)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct Receiver {
    latest: Option<u64>,
    closed: bool,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl Receiver {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new() -> Self {
        Self::default()
    }

    /// Empty output means clear the view now. A new grant requires a new Receiver.
    pub fn receive(&mut self, wire: &[u8]) -> Result<Vec<u8>, String> {
        if self.closed {
            return Err("closed".into());
        }
        if wire.len() > 5 << 20 {
            return Err("oversize".into());
        }
        let msg: Push = serde_json::from_slice(wire).map_err(|_| "invalid message")?;
        let Push::StreamFrame {
            seq,
            ts_us,
            width,
            height,
            keyframe,
            codec,
            data_b64,
        } = msg
        else {
            self.closed = true;
            return Ok(vec![]);
        };
        if self.latest.is_some_and(|last| seq <= last) {
            return Err("stale".into());
        }
        if !keyframe
            || codec != "jpeg"
            || ts_us == 0
            || !(1..=3840).contains(&width)
            || !(1..=2560).contains(&height)
            || data_b64.len() > 4 << 20
        {
            return Err("invalid frame".into());
        }
        let jpeg = STANDARD.decode(data_b64).map_err(|_| "invalid base64")?;
        let mut decoder = jpeg_decoder::Decoder::new(&jpeg[..]);
        decoder.read_info().map_err(|_| "invalid jpeg")?;
        let info = decoder.info().ok_or("missing dimensions")?;
        if (info.width, info.height) != (width, height) || !jpeg.ends_with(&[0xff, 0xd9]) {
            return Err("bad jpeg metadata".into());
        }
        self.latest = Some(seq);
        Ok(jpeg)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const BOARD: &[u8] = include_bytes!("../fixtures/board.json");
    #[test]
    fn daemon_sample() {
        let mut receiver = Receiver::new();
        assert_eq!(
            receiver.receive(BOARD).unwrap(),
            include_bytes!("../fixtures/board.jpg")
        );
        assert_eq!(receiver.receive(BOARD).unwrap_err(), "stale");
    }
    #[test]
    fn closed_is_terminal() {
        for end in [
            &include_bytes!("../fixtures/stop.json")[..],
            &include_bytes!("../fixtures/unavailable.json")[..],
        ] {
            let mut r = Receiver::new();
            assert!(r.receive(end).unwrap().is_empty());
            assert_eq!(r.receive(BOARD).unwrap_err(), "closed");
        }
    }
    #[test]
    fn rejects_other_messages_and_unbounded_or_mismatched_payloads() {
        let mut r = Receiver::new();
        assert!(r.receive(br#"{"type":"stream_input"}"#).is_err());
        assert!(r.receive(&vec![0; (5 << 20) + 1]).is_err());
        for (k, v) in [
            ("width", "99"),
            ("height", "9999"),
            ("codec", r#""avc1.42001f""#),
            ("data_b64", r#""AAAA""#),
            ("keyframe", "false"),
            ("extra", "true"),
        ] {
            let mut frame: serde_json::Value = serde_json::from_slice(BOARD).unwrap();
            frame[k] = serde_json::from_str(v).unwrap();
            assert!(
                r.receive(&serde_json::to_vec(&frame).unwrap()).is_err(),
                "{k}"
            );
        }
        assert!(r.receive(BOARD).is_ok());
    }
}
