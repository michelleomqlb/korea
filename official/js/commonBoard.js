
//문서뷰어 2023 일반
function preview_doc( bcIdx, cbIdx , streFileNm){		
 	console.log( "preview_doc :  " +bcIdx+", "+cbIdx +", "+streFileNm );	

	$.ajax({
			type: "GET",	
			url: "/cmm/fms/board/hancom/preview.do",
			data:  {"bcIdx":bcIdx, "cbIdx":cbIdx, "streFileNm":streFileNm},
			dataType : "json",	
			success:function(result) {
				__responseResult( result ); 
			},
			error: function(xhr, status, error) {
				alert(status);
			}
	}); 
 }

//사전정보공표대상
function preview_announce(fileSn ,  atchFileId,  streFileNm){
	
	console.log( "announce_preview :  " +fileSn+", "+atchFileId +", "+streFileNm );
	$.ajax({
			type: "GET",
			url: "/cmm/fms/announce/hancom/preview.do",			
			data:  {"bcIdx":'announce', "cbIdx":atchFileId, "fileSn":fileSn, "streFileNm":streFileNm},
			dataType : "json",	
			success:function(result) {
				__responseResult( result ); 				
			},
			error: function(xhr, status, error) {
				alert(status);
			}
	}); 
 }


//비공개대상정보세부기준
function preview_ckfile(streFileNm){		
 	console.log( " ckeditor file_name " + streFileNm );	

	$.ajax({
			type: "GET",
			url: "/cmm/fms/ckeditor/hancom/preview.do",			
			data:  {"file_name":streFileNm},
			dataType : "json",	
			success:function(result) {
				__responseResult( result ); 				
			},
			error: function(xhr, status, error) {
				alert(status);
			}
	}); 
 }


function __responseResult( result ) {
	console.log( JSON.stringify(result, null, 4));			
	if(result.outputValue == 0){
		//__preview_doc( result.transferUrl, result.viewparam );
		window.open(result.viewparam  +'&short_url=true&visible_sidebar=false');	
	}else {
		if (result.errmsg != null ) console.log(result.errmsg); 
//		else 
			alert(" 한컴 문서파일 변환을 실패했습니다.");
	}
}

function __preview_doc( transferUrl , viewparam){		
	console.log( "transferUrl :  " +transferUrl);
	$.ajax({
			type: "GET",
			url: transferUrl,			
			 dataType : "json", 
			 timeout : 5000,			
			success:function(resultdata) {
				console.log('transfer  response');
				console.log( JSON.stringify(resultdata, null, 4));
				var code = resultdata.docsconverter.result.code;
				var msg = resultdata.docsconverter.result.message;
				if (  code == '0000') {					
					window.open(viewparam );		
				} else {
					alert(code +',' + msg);
				}
			},
			error: function(xhr, status, error) {
				alert(status);
			}
	});	
}
//문서뷰어 2021
function fn_preview( bcIdx, cbIdx , streFileNm){	
	$.ajax({
			type: "POST",
			url: "/cmm/fms/board/preview.do",			
			
			data:  {"bcIdx":bcIdx, "cbIdx":cbIdx, "streFileNm":streFileNm},
			dataType : "json",	
			success:function(data) {
				console.log(data.outputValue + ", " +data.filename+", "+data.skinoutputPath);
				if(data.outputValue == 0){
					/* window.open("/preview/skin/doc.html?fn="+result.filename+"&rs=/synap_new/result/"+month,'_blank'); */
					window.open("/preview/skin/doc.html?fn="+data.filename+"&rs=" + data.skinoutputPath + "/");								
				}else {					 
					alert("문서파일 변환을 실패했습니다.");
				}				
			},
			error: function(xhr, status, error) {
				alert(status);
			}
	});
}

function upload_preview(sitecode ,  folderIdx,  streFileNm){
	
	console.log( "announce_preview :  " +sitecode+", "+folderIdx +", "+streFileNm );
	$.ajax({
			type: "POST",
			url: "/cmm/fms/ckeditor/preview.do",			
			data:  {"sitecode":sitecode, "folderIdx":folderIdx, "streFileNm":streFileNm},
			dataType : "json",	
			success:function(data) {
				console.log('noFile:' + data.noFile);
				console.log(data.outputValue + ", " +data.filename+", "+data.skinoutputPath);
				if(data.outputValue == 0){
					/* window.open("/preview/skin/doc.html?fn="+result.filename+"&rs=/synap_new/result/"+month,'_blank'); */
					window.open("/preview/skin/doc.html?fn="+data.filename+"&rs=" + data.skinoutputPath + "/");								
				}else {
					alert("문서파일 변환을 실패했습니다.");
				}				
			},
			error: function(xhr, status, error) {
				alert(status);
			}
	});
}

function byteCalculation( bytes ){
	var bytes = parseInt( bytes );
	var s = ['bytes', 'KB', 'MB', 'GB', 'TB', 'PB'];
	var e = Math.floor(Math.log(bytes) / Math.log(1024));
	if ( e == "-Infinity") { 
		return "0 " + s[0];
	} else {
		return ( bytes / Math.pow(1024, Math.floor(e))).toFixed(2) + " " + s[e];
	}
}
//사전정보공표대상
function announce_preview(fileSn ,  atchFileId,  streFileNm){
	
	console.log( "announce_preview :  " +fileSn+", "+atchFileId +", "+streFileNm );
	$.ajax({
			type: "POST",
			url: "/cmm/fms/announce/preview.do",			
			data:  {"bcIdx":'announce', "cbIdx":atchFileId, "fileSn":fileSn, "streFileNm":streFileNm},
			dataType : "json",	
			success:function(data) {
				console.log(data.outputValue + ", " +data.filename+", "+data.skinoutputPath);
				if(data.outputValue == 0){
					/* window.open("/preview/skin/doc.html?fn="+result.filename+"&rs=/synap_new/result/"+month,'_blank'); */
					window.open("/preview/skin/doc.html?fn="+data.filename+"&rs=" + data.skinoutputPath + "/");								
				}else {
					alert("문서파일 변환을 실패했습니다.");
				}				
			},
			error: function(xhr, status, error) {
				alert(status);
			}
	});
}

