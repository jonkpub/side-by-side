use rune::{App, AppSpec, Color, Cx, El, col, el, row, text, tok::type_};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    fn chooseGame(id: &str);
    fn hubReady();
}
#[derive(Default)]
struct Hub {
    selected: Option<usize>,
}
const GAMES: [(&str, &str, u32, u32); 5] = [
    ("four", "Four in a row", 0xc5f5eb, 0x087d86),
    ("chess", "Chess", 0xe2e0ff, 0x6855b1),
    ("dots", "Dots & Boxes", 0xffe5bd, 0xb75420),
    ("reversi", "Reversi", 0xdaf0c7, 0x3b814d),
    ("pairs", "Animal pairs", 0xffdce6, 0xb84269),
];
fn view(state: &Hub, _: &mut Cx<Hub>) -> El {
    let mut cards = row().w_full().h_full().gap(8.).fill(Color::srgb(0xe5f5f7));
    for (i, (id, name, bg, fg)) in GAMES.iter().copied().enumerate() {
        let mut art = col()
            .gap(if i == 1 { 0. } else { 3. })
            .padding(7.)
            .radius(10.)
            .fill(Color::srgb(fg));
        for y in 0..4 {
            let mut line = row().gap(if i == 1 { 0. } else { 3. });
            for x in 0..4 {
                let c = match i {
                    0 => {
                        if x + y >= 4 {
                            0xffc34e
                        } else if y > x {
                            0x39d6c6
                        } else {
                            0xf5ffff
                        }
                    }
                    1 => {
                        if (x + y) % 2 == 0 {
                            0xfffbef
                        } else {
                            0x9482de
                        }
                    }
                    4 => {
                        if (x + y) % 3 == 0 {
                            0xffbe53
                        } else if x == 1 || x == 2 {
                            0xfffbe8
                        } else {
                            0xff8ba7
                        }
                    }
                    3 => {
                        if (x + y) % 2 == 0 {
                            0x14324a
                        } else {
                            0xfffcf4
                        }
                    }
                    _ => {
                        if (x == 1 || x == 2) && y == 2 {
                            0xffb650
                        } else {
                            0xffefe1
                        }
                    }
                };
                let d = if i == 1 { 15. } else { 13. };
                line = line.child(
                    el().size(d, d)
                        .radius([7., 0., 3., 7., 4.][i])
                        .fill(Color::srgb(c)),
                );
            }
            art = art.child(line);
        }
        cards = cards.child(
            col()
                .key(id)
                .role("button")
                .label(name)
                .focusable(true)
                .w(0.)
                .grow(1.)
                .h_full()
                .center()
                .gap(12.)
                .radius(20.)
                .fill(Color::srgb(if state.selected == Some(i) { fg } else { bg }))
                .child(art)
                .child(text(name).font(type_::TITLE).color(Color::srgb(
                    if state.selected == Some(i) {
                        0xffffff
                    } else {
                        0x142e43
                    },
                )))
                .on_press(move |s: &mut Hub| {
                    s.selected = Some(i);
                    chooseGame(id);
                }),
        );
    }
    cards
}
#[wasm_bindgen(start)]
pub fn start() {
    let mut announced = false;
    App::new(AppSpec::new(
        "Choose a game",
        (680., 172.),
        Hub::default,
        view,
    ))
    .canvas_id("picker")
    .on_frame_drawn(move |_| {
        if !announced {
            announced = true;
            hubReady();
        }
    })
    .run();
}
