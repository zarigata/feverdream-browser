// N-API wrapper around Brave's adblock-rust engine.
//
// Exposes:
//   newEngine(filterLists: string[], resources?: string) -> External
//   check(engine, url, sourceUrl, requestType) -> boolean
//   cosmeticResources(engine, url) -> string (JSON: { hide_selectors, style_selectors, exceptions, injections, filters })
//   hiddenClassIdSelectors(engine, classes, ids, exceptions) -> string[] (CSS selectors)
//   serialize(engine) -> Buffer
//   deserialize(buffer) -> External
//   getListMetadata(engine) -> string (JSON)
#![deny(clippy::unwrap_used)]

use adblock::engine::Engine;
use adblock::lists::{FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::resources::Resource;
use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::collections::HashSet;

struct EngineHandle {
    engine: Engine,
}

fn parse_resources(resources_json: Option<String>) -> Result<Vec<Resource>> {
    match resources_json {
        None => Ok(Vec::new()),
        Some(s) if s.trim().is_empty() => Ok(Vec::new()),
        Some(s) => serde_json::from_str::<Vec<Resource>>(&s)
            .map_err(|e| Error::from_reason(format!("invalid resources json: {e}"))),
    }
}

#[napi]
pub fn new_engine(filter_lines: Vec<String>, resources_json: Option<String>) -> Result<External<EngineHandle>> {
    let mut filter_set = FilterSet::new(true);
    let options = ParseOptions {
        format: adblock::lists::FilterFormat::Standard,
        ..Default::default()
    };
    for list in &filter_lines {
        filter_set.add_filters(list.lines(), options.clone());
    }
    let resources = parse_resources(resources_json)?;
    let engine = Engine::from_filter_set(filter_set, true);
    let mut handle = EngineHandle { engine };
    if !resources.is_empty() {
        handle.engine.use_resources(resources);
    }
    Ok(External::new(handle))
}

#[napi]
pub fn check(handle: &External<EngineHandle>, url: String, source_url: String, request_type: String) -> bool {
    match Request::new(&url, &source_url, &request_type) {
        Ok(request) => handle.engine.check_network_request(&request).matched,
        Err(_) => false,
    }
}

#[napi]
pub fn cosmetic_resources(handle: &External<EngineHandle>, url: String) -> String {
    let resources = handle.engine.url_cosmetic_resources(&url);
    serde_json::json!({
        "hide_selectors": resources.hide_selectors,
        "style_selectors": resources.procedural_actions,
        "exceptions": resources.exceptions.iter().collect::<Vec<&String>>(),
        "injections": resources.injected_script,
        "generichide": resources.generichide,
    })
    .to_string()
}

#[napi]
pub fn hidden_class_id_selectors(
    handle: &External<EngineHandle>,
    classes: Vec<String>,
    ids: Vec<String>,
    exceptions: Vec<String>,
) -> Vec<String> {
    let exceptions: HashSet<String> = exceptions.into_iter().collect();
    handle
        .engine
        .hidden_class_id_selectors(&classes, &ids, &exceptions)
}

#[napi]
pub fn serialize(handle: &External<EngineHandle>) -> Buffer {
    handle.engine.serialize().into()
}

#[napi]
pub fn deserialize(data: Buffer) -> Result<External<EngineHandle>> {
    let mut engine = Engine::from_filter_set(FilterSet::new(true), true);
    engine
        .deserialize(&data)
        .map_err(|e| Error::from_reason(format!("adblock engine deserialize failed: {e:?}")))?;
    Ok(External::new(EngineHandle { engine }))
}
