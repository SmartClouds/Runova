//! Boards, the task manager for teams (E144), straight from the website and without a computer.
//!
//! `model` is what the server sends, `logic`, `time`, `calendar`, `activity` and `rules` work out what
//! it means, `store` draws changes before the server has taken them, `state` reads and keeps up, `acts`
//! does what a person asks, `new_card` takes a new one with its files there, and `draw` and `form` make the views native code shows.

pub mod activity;
mod acts;
pub mod calendar;
mod draw;
mod form;
pub mod logic;
pub mod markdown;
pub mod model;
mod new_card;
pub mod rules;
pub(crate) mod state;
mod store;
pub mod time;
pub mod view;
