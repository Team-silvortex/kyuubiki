// Only for the opt-in installed-window cancellation trial. Delegate the
// computation and buffer ownership to the actual template SDK library.
use std::{ffi::c_void, time::Duration};

/// # Safety
/// The caller must satisfy the template's JSON C ABI, including valid input
/// and output pointers. No pointers are retained after this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn run_delayed_template_json(
    data: *const u8,
    length: usize,
    output: *mut c_void,
) -> i32 {
    if !data.is_null() && length > 0 && length <= 64 * 1024 {
        let input = unsafe { std::slice::from_raw_parts(data, length) };
        let marker = br#""hold_for_cancel":true"#;
        if input.windows(marker.len()).any(|s| s == marker) {
            std::thread::sleep(Duration::from_secs(240));
        }
    }
    unsafe { kyuubiki_operator_template::run_template_operator_json(data, length, output.cast()) }
}
