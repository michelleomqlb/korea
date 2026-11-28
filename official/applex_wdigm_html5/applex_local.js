/***********************************************
 * WinnerDigm PS-Filter
 * Version: 5.0.6
 * HTML5 Filter + IFrame Filter
 **********************************************/

//------------------------------------------------//
//		PS-Filter Configure						  //
//------------------------------------------------//
var wd_root_path	  = '';  		// 예제: '/root'
var wd_fileup_lib	  = '';			// 예제: cos & ''
var wd_enable_fmanager= false;		// 필터 메니저 사용 여부: 1 || true - 사용, 0 || false - 사용 안함
var wd_enable_ui	  = true;		// UI 상용 여부: 1 || true 
var wd_bword_space    = true;		// 금직어 true : 공백체크, false : 단어
var wd_debug          = false;		// 디버그 할때 사용

var wd_uri_fmanager	  = 'http://localhost:9090/FilterManager/detect/detect_process.jsp';		// 필터 메니저 url 주소
var wd_uri_fileconv   = wd_root_path+'/applex_wdigm_html5/applet/jsp/fileup_cu_old.jsp';				// 파일 업로드 & 변환
var wd_uri_getip 	  = wd_root_path+'/applex_wdigm_html5/applet/jsp/ip.jsp';							// 아이피 주소 빋기

/*    Example   
var uri_filter_man 	= 'https://192.168.1.17:443/FilterManager/detect/detect_process.jsp';	// 필터 메니저 url 주소
var uri_filter_man 	= 'http://192.168.1.17:8080/FilterManager/detect/detect_process.jsp';	// 필터 메니저 url 주소
uri_convert 		= wd_root_path+'/applex_wdigm_html5/applet/jsp/fileup_cos.jsp';				// 파일 업로드 & 변환
*/

//-------------------------------------------------//
//		<JavaScript> 추가							   //
//-------------------------------------------------//
//document.write("<script src='"+wd_root_path+"/applex_wdigm_html5/applet/jquery-1.10.2.min.js'></script>");
//document.write("<script src='"+wd_root_path+"/applex_wdigm_html5/applet/jquery-2.1.4.js'></script>");

/*		<Policy> & Jquery Script		*/
document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/policy.js'></script>");
document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/b_word.js'></script>");
document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/b_word2.js'></script>");
document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/jquery/jquery-latest.js'></script>");

/*		<PrivacyScan> Script			*/
document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/wdigm_constain.js'></script>");
document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/wdigm_lib.js'></script>");

/*		<AlertUI> Script				*/
if(wd_enable_ui == 1)
{
	document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/wdigm_expr.js'></script>");
	document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/wdigm_api.js'></script>");
	
	//document.write("<script src='"+wd_root_path+"/applex_wdigm_html5/applet/alert/js/jquery.js' type=\"text/javascript\"></script\>");
	document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/ui/js/jquery.ui.draggable.js' type=\"text/javascript\"\></script\>");
	document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/ui/js/jquery.alerts.js' type=\"text/javascript\"\></script\>");
	
	document.write("<link href='"+wd_root_path+"/applex_wdigm_html5/applet/ui/css/jquery.alerts.css' rel=\"stylesheet\" type=\"text/css\" media=\"screen\" /\>");
	document.write("<link href='"+wd_root_path+"/applex_wdigm_html5/applet/ui/css/ui.alert.css' rel=\"stylesheet\" type=\"text/css\"  /\>");
}else{
	document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/wdigm_expr_a.js'></script>");
	document.write("<script type='text/javascript' src='"+wd_root_path+"/applex_wdigm_html5/applet/wdigm_api_a.js'></script>");
}

//-------------------------------------------------//
//		file <OnChange="wd_filecheck(this,formname)">							   //
//-------------------------------------------------//
function wd_filecheck(FileType, fileForm)
{
	if(IEversion()){
		//$("#write").attr("disabled",true);
//		$("#wd_img").hide();
//		$("#wd_btn").attr("disabled","disabled");
//				document.charset = 'utf-8';
		
		fileForm.action = wd_uri_fileconv;
		fileForm.target = "uploadIFrame1";
		fileForm.submit();
		
		$("#uploadIFrame1").load(function (){
//			$("#wd_btn").attr("disabled", false);
//			$("#wd_img").show();
		});
//				document.charset = 'euc-kr';
	}	
}

//-------------------------------------------------//
//		HTML <TAG> replace						   //
//-------------------------------------------------//
function wd_tagremover(str)
{
	return str.replace(/(<([^>]+)>)/ig,"");
}

//-------------------------------------------------//
//		FORM <FileCount> Check					   //
//-------------------------------------------------//
function wd_formFileCount(fileForm)
{
	var count=0;
	if(wd_fileup_lib == 'cos'){
		for(var iform = 0; iform < fileForm.length; iform++){
			var iFormType = fileForm[iform].type;
			if(iFormType=='file'){
				count++;
			}
		}
		return count;
	}
}

//-------------------------------------------------//
//		<File DELETE> check						   //
//-------------------------------------------------//
function wd_formFileDelete(dltFormValue)
{
	if(!(delFiles.indexOf(dltFormValue) > -1))
	{
		delFiles = delFiles+dltFormValue+':';
	}
}

//-------------------------------------------------//
//		<BROWSER> check	Internet Explorer Version  //
//-------------------------------------------------//
function IEversion()
{
	if(navigator.appName.charAt(0)=='M'|| navigator.appVersion.indexOf('rv:11.0') != -1){  // IEVersion
		return true;
	}else{
		return false;
	}
}