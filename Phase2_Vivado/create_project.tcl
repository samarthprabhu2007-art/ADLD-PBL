# create_project.tcl -- rebuild the ADLDSEE Vivado project for the EDGE Artix 7 board (XC7A50T).
#   vivado -mode batch -source create_project.tcl                      (builds in <home>/ADLDSEE_repo)
#   vivado -mode batch -source create_project.tcl -tclargs C:/my/dir   (builds in C:/my/dir)
# Use a folder without spaces and outside OneDrive. An existing folder is never overwritten.
set here [file dirname [file normalize [info script]]]
set home [expr {[info exists ::env(USERPROFILE)] ? $::env(USERPROFILE) : $::env(HOME)}]
set proj [expr {$argc > 0 ? [file normalize [lindex $argv 0]] : [file join $home ADLDSEE_repo]}]
if {[file exists $proj]} { error "$proj already exists. Choose another folder with -tclargs." }

create_project ADLDSEE $proj -part xc7a50tftg256-1
import_files -norecurse [glob -directory [file join $here src] *.v]
import_files -fileset constrs_1 -norecurse [list [file join $here constraints ADLDSEE.xdc]]
import_files -fileset sim_1 -norecurse [glob -directory [file join $here sim] tb_*.v]
set_property top ADLDSEE [current_fileset]
set_property top tb_adpll [get_filesets sim_1]
set_property -name {xsim.simulate.runtime} -value {all} -objects [get_filesets sim_1]
update_compile_order -fileset sources_1

launch_runs impl_1 -to_step write_bitstream -jobs 4
wait_on_run impl_1
if {[get_property PROGRESS [get_runs impl_1]] ne "100%"} { error "Build failed. Open the project and read the messages." }
open_run impl_1
report_timing_summary -file $proj/timing.rpt
report_utilization    -file $proj/utilization.rpt
puts "RESULT WNS = [get_property SLACK [get_timing_paths -setup -max_paths 1]] ns"
puts "RESULT WHS = [get_property SLACK [get_timing_paths -hold -max_paths 1]] ns"
file copy [glob $proj/ADLDSEE.runs/impl_1/ADLDSEE.bit] $proj/ADLDSEE.bit
puts "RESULT BIT = $proj/ADLDSEE.bit"
close_project
