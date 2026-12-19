// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

mod rust_interface;

use std::fs;

use anki_proto_gen::descriptors_path;
use anyhow::Context;
use anyhow::Result;
use prost_reflect::DescriptorPool;

fn main() -> Result<()> {
    println!("cargo:rerun-if-changed=../out/buildhash");
    let buildhash = fs::read_to_string("../out/buildhash").unwrap_or_default();
    println!("cargo:rustc-env=BUILDHASH={buildhash}");

    let descriptors_path = descriptors_path();
    println!("cargo:rerun-if-changed={}", descriptors_path.display());
    let pool = DescriptorPool::decode(std::fs::read(descriptors_path)?.as_ref())?;
    rust_interface::write_rust_interface(&pool)?;
    write_rpc_services_json(&pool)?;
    Ok(())
}

/// Export the Backend service/method indices used by `Backend::run_service_method`
/// so that the JavaScript side can dispatch RPCs without duplicating the proto
/// descriptor logic.
fn write_rpc_services_json(pool: &DescriptorPool) -> Result<()> {
    let (_, backend_services) = anki_proto_gen::get_services(pool);
    let mut backend_services = backend_services
        .iter()
        .filter(|s| s.name != "BackendFrontendService")
        .collect::<Vec<_>>();
    backend_services.sort_by_key(|s| s.index);

    let services = backend_services
        .iter()
        .map(|service| {
            let mut methods = service
                .all_methods()
                .map(|method| (method.proto.name(), method.index))
                .collect::<Vec<_>>();
            methods.sort_by_key(|(_, index)| *index);
            let methods = methods
                .into_iter()
                .map(|(name, index)| serde_json::json!({ "name": name, "index": index }))
                .collect::<Vec<_>>();
            serde_json::json!({
                "name": service.name.trim_start_matches("Backend"),
                "index": service.index,
                "methods": methods,
            })
        })
        .collect::<Vec<_>>();

    let json = serde_json::json!({ "services": services });
    let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let path = manifest_dir
        .parent()
        .context("missing workspace root")?
        .join("rpc-services.json");
    std::fs::write(path, serde_json::to_string_pretty(&json)?)?;
    Ok(())
}
